"""Text extraction from uploaded documents.

The extractor's single job is to recover the document's original wording in reading
order. It never summarises, rewrites, or "cleans up" content: the only normalisation is
trimming trailing whitespace on each line and dropping blocks that are entirely blank.

Besides the text it records presentation hints (font size, heading vs paragraph) and the
PDF's own outline, so the reader can display the document well. Hints never alter text.

New formats (e.g. DOCX) plug in by adding an extractor function and registering it in
EXTRACTORS; the rest of the app works with the format-neutral DocumentContent model.
"""

from collections import Counter
from collections.abc import Callable
from dataclasses import dataclass, field

import pymupdf

from app.schemas import DocumentContent, OutlineEntry, Page, TextBlock
from app.services.blocks import MONO_SHARE, code_layout, is_mono, is_note, looks_like_code

# Increase when extraction improves, so stored documents are refreshed on next open.
EXTRACTOR_VERSION = 2


class ExtractionError(Exception):
    """Raised when a file cannot be parsed. The message is safe to show to users."""


_TEXT_BLOCK = 0  # PyMuPDF block type for text (1 = image)
_BOLD_FLAG = 16  # PyMuPDF span flag bit for bold

# Heading heuristics: noticeably larger than body text, or a short all-bold single line.
_HEADING_SIZE_RATIO = 1.15
_HEADING_MAX_WORDS = 25
_BOLD_HEADING_MAX_WORDS = 12


@dataclass
class _RawBlock:
    text: str
    bbox: tuple[float, float, float, float]
    font_size: float
    all_bold: bool
    line_count: int
    is_code: bool = False
    lines: list[dict] = field(default_factory=list)


def _clean_block_text(raw: str) -> str:
    lines = [line.rstrip() for line in raw.splitlines()]
    # Drop leading/trailing empty lines but keep internal structure intact.
    while lines and not lines[0].strip():
        lines.pop(0)
    while lines and not lines[-1].strip():
        lines.pop()
    return "\n".join(lines)


def _meta(doc: pymupdf.Document, key: str) -> str | None:
    value = (doc.metadata or {}).get(key) or ""
    return value.strip() or None


def _read_block(block: dict, size_chars: Counter) -> _RawBlock | None:
    """Turn a PyMuPDF 'dict' text block into text plus style info."""
    lines: list[str] = []
    block_sizes: Counter = Counter()
    all_bold = True
    mono_chars = 0
    for line in block.get("lines", []):
        spans = line.get("spans", [])
        lines.append("".join(s.get("text", "") for s in spans))
        for s in spans:
            n = len(s.get("text", "").strip())
            if not n:
                continue
            size = round(float(s.get("size", 0)), 1)
            block_sizes[size] += n
            if is_mono(s):
                mono_chars += n
            if not (s.get("flags", 0) & _BOLD_FLAG):
                all_bold = False

    text = _clean_block_text("\n".join(lines))
    if not text.strip() or not block_sizes:
        return None
    is_code = mono_chars >= MONO_SHARE * sum(block_sizes.values()) or looks_like_code(text)
    if is_code:
        text = code_layout(block["lines"]) or text
    size_chars.update(block_sizes)
    return _RawBlock(
        text=text,
        bbox=tuple(block["bbox"]),
        font_size=block_sizes.most_common(1)[0][0],
        all_bold=all_bold,
        line_count=text.count("\n") + 1,
        is_code=is_code,
        lines=block["lines"] if is_code else [],
    )


def _merge_code(blocks: list[_RawBlock]) -> list[_RawBlock]:
    """Blank lines split one listing into several PDF blocks; join them again."""
    out: list[_RawBlock] = []
    for b in blocks:
        prev = out[-1] if out else None
        if prev and prev.is_code and b.is_code:
            gap = b.bbox[1] - prev.bbox[3]
            overlaps = b.bbox[0] < prev.bbox[2] and prev.bbox[0] < b.bbox[2]
            if -b.font_size <= gap <= 2.5 * b.font_size and overlaps:
                lines = prev.lines + b.lines
                text = code_layout(lines)
                out[-1] = _RawBlock(
                    text=text,
                    bbox=(
                        min(prev.bbox[0], b.bbox[0]),
                        min(prev.bbox[1], b.bbox[1]),
                        max(prev.bbox[2], b.bbox[2]),
                        max(prev.bbox[3], b.bbox[3]),
                    ),
                    font_size=prev.font_size,
                    all_bold=prev.all_bold and b.all_bold,
                    line_count=text.count("\n") + 1,
                    is_code=True,
                    lines=lines,
                )
                continue
        out.append(b)
    return out


def _role(block: _RawBlock, body_size: float) -> str:
    if block.is_code:
        return "code"
    if is_note(block.text):
        return "note"
    words = len(block.text.split())
    if body_size and block.font_size >= body_size * _HEADING_SIZE_RATIO and words <= _HEADING_MAX_WORDS:
        return "heading"
    if block.all_bold and block.line_count == 1 and words <= _BOLD_HEADING_MAX_WORDS:
        return "heading"
    return "paragraph"


def _outline(doc: pymupdf.Document) -> list[OutlineEntry]:
    entries: list[OutlineEntry] = []
    try:
        toc = doc.get_toc(simple=True)
    except Exception:  # a broken outline must not break extraction
        return entries
    for level, title, page in toc:
        title = (title or "").strip()
        if title and 1 <= page <= doc.page_count and level >= 1:
            entries.append(OutlineEntry(level=level, title=title, page=page))
    return entries


def extract_pdf(data: bytes, max_pages: int | None = None) -> DocumentContent:
    """Extract text blocks from PDF bytes, page by page, in natural reading order."""
    try:
        doc = pymupdf.open(stream=data, filetype="pdf")
    except Exception as exc:  # PyMuPDF raises several exception types for bad input
        raise ExtractionError("The file could not be opened as a PDF. It may be corrupt.") from exc

    with doc:
        if doc.needs_pass:
            raise ExtractionError("This PDF is password-protected. Please upload an unlocked copy.")
        if doc.page_count == 0:
            raise ExtractionError("This PDF has no pages.")
        if max_pages is not None and doc.page_count > max_pages:
            raise ExtractionError(f"This PDF has {doc.page_count} pages; the limit is {max_pages}.")

        # Pass 1: read every block and tally font sizes (weighted by characters).
        size_chars: Counter = Counter()
        raw_pages: list[tuple[pymupdf.Page, list[_RawBlock]]] = []
        for page in doc:
            # sort=True orders blocks top-to-bottom, left-to-right (reading order).
            page_dict = page.get_text("dict", sort=True)
            blocks = [
                rb
                for b in page_dict.get("blocks", [])
                if b.get("type") == _TEXT_BLOCK and (rb := _read_block(b, size_chars))
            ]
            raw_pages.append((page, _merge_code(blocks)))

        # The most common size is the body text size.
        body_size = size_chars.most_common(1)[0][0] if size_chars else 0.0

        # Pass 2: build the output model.
        pages: list[Page] = []
        word_count = 0
        empty_pages: list[int] = []
        for page, raw_blocks in raw_pages:
            blocks = [
                TextBlock(
                    index=i,
                    text=rb.text,
                    bbox=rb.bbox,
                    role=_role(rb, body_size),
                    font_size=rb.font_size,
                )
                for i, rb in enumerate(raw_blocks)
            ]
            word_count += sum(len(b.text.split()) for b in blocks)
            if not blocks:
                empty_pages.append(page.number + 1)
            pages.append(Page(number=page.number + 1, width=page.rect.width, height=page.rect.height, blocks=blocks))

        warnings: list[str] = []
        if word_count == 0:
            warnings.append(
                "No selectable text was found. This looks like a scanned/image-only PDF; "
                "OCR support is not available yet."
            )
        elif empty_pages:
            listed = ", ".join(map(str, empty_pages[:10])) + ("…" if len(empty_pages) > 10 else "")
            warnings.append(f"No text found on page(s): {listed}. They may contain only images.")

        return DocumentContent(
            title=_meta(doc, "title"),
            author=_meta(doc, "author"),
            page_count=doc.page_count,
            word_count=word_count,
            pages=pages,
            outline=_outline(doc),
            warnings=warnings,
            extractor_version=EXTRACTOR_VERSION,
        )


# Registry: lowercase file extension -> extractor function.
Extractor = Callable[[bytes, int | None], DocumentContent]

EXTRACTORS: dict[str, Extractor] = {
    "pdf": extract_pdf,
}


def looks_like_pdf(data: bytes) -> bool:
    # The PDF header may be preceded by a few junk bytes; the spec tolerates up to 1 KB.
    return b"%PDF-" in data[:1024]
