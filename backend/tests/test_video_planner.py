from pathlib import Path

from app.schemas import DocumentContent, Page, TextBlock
from app.video.planner import plan_slides
from app.video.text import reflow, split_sentences


def block(i, text, role="paragraph"):
    return TextBlock(index=i, text=text, bbox=(0, 0, 1, 1), role=role)


def content(*pages):
    return DocumentContent(
        title="Doc",
        author="Ada",
        page_count=len(pages),
        word_count=0,
        pages=[Page(number=n + 1, width=595, height=842, blocks=b) for n, b in enumerate(pages)],
    )


LONG = " ".join(f"Sentence number {i} explains something in detail." for i in range(30))


# --- text helpers --------------------------------------------------------------------


def test_reflow_matches_frontend_rules():
    assert reflow("a well-\nknown fact\nhere") == "a well-known fact here"
    assert reflow("Jean-\nPaul") == "Jean- Paul"


def test_split_sentences_tiles_text_exactly():
    text = "Dr. Smith arrived. He said “hello!” Then (quietly) left… The end"
    parts = split_sentences(text)
    assert "".join(parts) == text
    assert parts[0].startswith("Dr. Smith arrived.")  # tiny "Dr." fragment merged


def test_split_sentences_limits_length():
    text = "word, " * 100 + "end."
    parts = split_sentences(text, limit=80)
    assert "".join(parts) == text
    assert all(len(p) <= 80 for p in parts)


# --- planner -------------------------------------------------------------------------


def test_every_character_is_narrated_once_in_order():
    pages = [
        [block(0, "Introduction", "heading"), block(1, "First line\nwraps here. Second sentence."), block(2, LONG)],
        [block(0, "Details", "heading"), block(1, "Closing words.")],
    ]
    c = content(*pages)
    plan = plan_slides(c, doc_title="Doc")
    narrated = "".join(s.text for s in plan.sentences)
    original = "".join(reflow(b.text) for p in c.pages for b in p.blocks)
    assert narrated == original
    assert [s.id for s in plan.sentences] == list(range(len(plan.sentences)))


def test_headings_start_slides_and_long_text_continues():
    c = content([block(0, "Introduction", "heading"), block(1, LONG), block(2, "Short tail.")])
    plan = plan_slides(c, doc_title="Doc", budget=300)
    kinds = [s.kind for s in plan.slides]
    assert kinds[0] == "title"
    content_slides = plan.slides[1:]
    assert content_slides[0].title == "Introduction"
    assert content_slides[0].title_sentence.text == "Introduction"
    assert len(content_slides) > 2
    assert all(s.title == "Introduction" for s in content_slides)
    assert all(s.continued for s in content_slides[1:])
    assert all(s.body_chars <= 300 for s in content_slides)


def test_consecutive_headings_become_title_and_subheading():
    c = content([block(0, "Chapter 1", "heading"), block(1, "Key ideas", "heading"), block(2, "Body.")])
    slide = plan_slides(c, doc_title="Doc").slides[1]
    assert slide.title == "Chapter 1"
    assert [p.role for p in slide.paragraphs] == ["subheading", "paragraph"]


def test_text_before_any_heading_gets_an_untitled_slide():
    plan = plan_slides(content([block(0, "Just text.")]), doc_title="Doc")
    assert plan.slides[1].title is None
    assert plan.slides[1].sentences[0].spoken == "Just text."


def test_page_range_is_respected():
    c = content([block(0, "One.")], [block(0, "Two.")], [block(0, "Three.")])
    plan = plan_slides(c, doc_title="Doc", start_page=2, end_page=2)
    assert [s.spoken for s in plan.sentences] == ["Two."]
    assert plan.slides[1].pages == [2]


def test_figures_attach_to_slides_and_extras_get_figure_slides():
    c = content([block(0, "Intro", "heading"), block(1, "Text on page one.")], [block(0, "Page two.")])
    figs = {1: [Path("a.png"), Path("b.png")], 2: [Path("c.png")]}
    plan = plan_slides(c, doc_title="Doc", figures=figs)
    kinds = [(s.kind, s.figure.path.name if s.figure else None) for s in plan.slides]
    # Page 2's short text shares the slide with page 1 (which already shows a.png),
    # so both extra figures get figure slides, in page order.
    assert kinds == [("title", None), ("content", "a.png"), ("figure", "b.png"), ("figure", "c.png")]
    fig_slide = next(s for s in plan.slides if s.kind == "figure")
    assert fig_slide.title == "Intro" and fig_slide.sentences == []


def test_figures_on_text_free_pages_still_appear():
    c = content([block(0, "Text.")], [], [block(0, "More.")])
    plan = plan_slides(c, doc_title="Doc", figures={2: [Path("only.png")]})
    names = [s.figure.path.name for s in plan.slides if s.figure]
    assert names == ["only.png"]


def test_figure_for_a_later_slide_attaches_to_that_slide():
    c = content([block(0, "Intro", "heading"), block(1, "One.")], [block(0, "Two", "heading"), block(1, "Two.")])
    plan = plan_slides(c, doc_title="Doc", figures={2: [Path("c.png")]})
    two = next(s for s in plan.slides if s.title == "Two")
    assert two.figure.path.name == "c.png"
