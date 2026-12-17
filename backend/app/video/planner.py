"""Turn extracted document content into an ordered list of slides.

Rules
- A heading starts a new slide and becomes its title (and is narrated).
- Paragraphs fill the slide until a character budget is reached; the rest continues on
  a new slide with the same title ("continued").
- Every character of every selected block appears exactly once, in order, as narration
  units ("sentences"). Nothing is summarised or reworded.
- Code gets its own slides with its layout kept. It is read aloud line by line only if
  asked for; otherwise the narrator says "Code example, N lines" while it is shown.
- Figures extracted from a page are attached to the first slide showing that page;
  extra figures get their own short, silent figure slide.
"""

from dataclasses import dataclass, field
from pathlib import Path

from app.schemas import DocumentContent
from app.video.text import reflow, speakable_code, split_sentences

BODY_CHAR_BUDGET = 600
MAX_TITLE_CHARS = 120
CODE_LINES_PER_SLIDE = 16


@dataclass
class Sentence:
    id: int
    text: str  # exact slice of the original (display) text, may end with whitespace
    say: str | None = None  # what the voice says, when that differs (code)

    @property
    def spoken(self) -> str:
        return self.say or self.text.strip()

    @property
    def caption(self) -> str:
        return self.text.strip() or f"[{self.say}]"


@dataclass
class Paragraph:
    role: str  # "paragraph" | "subheading" | "note"
    sentences: list[Sentence]

    @property
    def chars(self) -> int:
        return sum(len(s.text) for s in self.sentences)


@dataclass
class Figure:
    path: Path
    page: int


@dataclass
class Slide:
    kind: str  # "title" | "content" | "code" | "figure"
    title: str | None = None
    title_sentence: Sentence | None = None  # narrated heading
    continued: bool = False
    paragraphs: list[Paragraph] = field(default_factory=list)
    pages: list[int] = field(default_factory=list)
    figure: Figure | None = None
    code: list[Sentence] = field(default_factory=list)  # one per line; blank lines have id -1
    code_intro: Sentence | None = None  # said instead of reading the code

    @property
    def body_chars(self) -> int:
        return sum(p.chars for p in self.paragraphs)

    @property
    def sentences(self) -> list[Sentence]:
        """Narration order: the heading, then body sentences."""
        out = [self.title_sentence] if self.title_sentence else []
        for p in self.paragraphs:
            out.extend(p.sentences)
        if self.code_intro:
            out.append(self.code_intro)
        elif self.kind == "code":
            out.extend(line for line in self.code if line.id >= 0)
        return out

    def add_page(self, page: int) -> None:
        if page not in self.pages:
            self.pages.append(page)


@dataclass
class SlidePlan:
    title: str
    author: str | None
    slides: list[Slide]

    @property
    def sentences(self) -> list[Sentence]:
        return [s for slide in self.slides for s in slide.sentences]


def plan_slides(
    content: DocumentContent,
    *,
    doc_title: str,
    start_page: int = 1,
    end_page: int | None = None,
    figures: dict[int, list[Path]] | None = None,
    budget: int = BODY_CHAR_BUDGET,
    read_code: bool = False,
) -> SlidePlan:
    end_page = end_page or content.page_count
    figures = figures or {}
    counter = 0

    def make_sentences(text: str) -> list[Sentence]:
        nonlocal counter
        out = []
        for piece in split_sentences(text):
            if piece.strip():
                out.append(Sentence(id=counter, text=piece))
                counter += 1
        return out

    slides: list[Slide] = [Slide(kind="title", title=doc_title)]
    current: Slide | None = None
    last_title: str | None = None

    def new_slide(title: str | None, continued: bool) -> Slide:
        nonlocal current
        current = Slide(kind="content", title=title, continued=continued)
        slides.append(current)
        return current

    def add_code(text: str, page: int) -> None:
        nonlocal counter, current
        lines = text.split("\n")
        total = sum(1 for line in lines if line.strip())
        for start in range(0, len(lines), CODE_LINES_PER_SLIDE):
            slide = Slide(kind="code", title=last_title, continued=bool(last_title), pages=[page])
            for line in lines[start : start + CODE_LINES_PER_SLIDE]:
                say = speakable_code(line) if read_code else ""
                slide.code.append(Sentence(id=counter if say else -1, text=line, say=say or None))
                counter += bool(say)
            if not read_code:
                count = "1 line" if total == 1 else f"{total} lines"
                say = f"Code example, {count}." if start == 0 else "The code continues."
                slide.code_intro = Sentence(id=counter, text="", say=say)
                counter += 1
            slides.append(slide)
        current = None  # following text starts a fresh slide

    for page in content.pages:
        if not (start_page <= page.number <= end_page):
            continue
        for block in page.blocks:
            if not block.text.strip():
                continue
            if block.role == "code":
                add_code(block.text, page.number)
                continue
            text = reflow(block.text)
            is_heading = block.role == "heading" and len(text.strip()) <= MAX_TITLE_CHARS

            if is_heading:
                if current is not None and current.title_sentence and not current.paragraphs:
                    # Consecutive headings: keep the first as title, show this one as a subheading.
                    current.paragraphs.append(Paragraph("subheading", make_sentences(text)))
                    current.add_page(page.number)
                    continue
                sentence = Sentence(id=counter, text=text)
                counter += 1
                slide = new_slide(text.strip(), continued=False)
                slide.title_sentence = sentence
                slide.add_page(page.number)
                last_title = text.strip()
                continue

            sentences = make_sentences(text)
            if current is None:
                new_slide(last_title, continued=any(s.title == last_title for s in slides[1:]) and bool(last_title))
            # Start a new slide if this paragraph would overflow a slide that has body text.
            if current.paragraphs and current.body_chars + len(text) > budget:
                new_slide(last_title, continued=True)

            role = "note" if block.role == "note" else "paragraph"
            para = Paragraph(role, [])
            current.paragraphs.append(para)
            current.add_page(page.number)
            for s in sentences:
                if para.sentences and current.body_chars + len(s.text) > budget:
                    # Paragraph longer than a slide: continue it on the next slide.
                    new_slide(last_title, continued=True)
                    para = Paragraph(role, [])
                    current.paragraphs.append(para)
                    current.add_page(page.number)
                para.sentences.append(s)

    _attach_figures(slides, figures, start_page, end_page)
    return SlidePlan(title=doc_title, author=content.author, slides=slides)


def _attach_figures(slides: list[Slide], figures: dict[int, list[Path]], start: int, end: int) -> None:
    for page in sorted(figures):
        if not (start <= page <= end):
            continue
        pending = [Figure(path=p, page=page) for p in figures[page]]
        # Last slide that shows this page (figures follow the text that introduces them).
        anchor = None
        for i, slide in enumerate(slides):
            if slide.kind == "content" and page in slide.pages:
                if slide.figure is None and pending:
                    slide.figure = pending.pop(0)
                anchor = i
        if anchor is None:
            # Page has figures but no text: place them after the last slide of an earlier page.
            anchor = max((i for i, s in enumerate(slides) if s.pages and max(s.pages) < page), default=len(slides) - 1)
        title = next((s.title for s in reversed(slides[: anchor + 1]) if s.title and s.kind != "title"), None)
        # Go past figure slides already placed here for earlier pages, keeping page order.
        pos = anchor + 1
        while pos < len(slides) and slides[pos].kind == "figure":
            pos += 1
        for fig in pending:
            slides.insert(pos, Slide(kind="figure", title=title, pages=[page], figure=fig))
            pos += 1
