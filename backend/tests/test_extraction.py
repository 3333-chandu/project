import pymupdf
import pytest

from app.services.extraction import ExtractionError, extract_pdf, looks_like_pdf


def test_extracts_text_verbatim_in_reading_order(pdf_factory):
    data = pdf_factory(
        [["First paragraph on page one.", "Second paragraph, unchanged!"], ["Page two text."]],
        title="Sample Doc",
    )
    content = extract_pdf(data)

    assert content.page_count == 2
    assert content.title == "Sample Doc"
    assert [b.text for b in content.pages[0].blocks] == [
        "First paragraph on page one.",
        "Second paragraph, unchanged!",
    ]
    assert content.pages[1].blocks[0].text == "Page two text."
    assert content.pages[0].number == 1
    assert content.word_count == 5 + 3 + 3
    assert content.warnings == []


def test_block_indices_and_bbox(pdf_factory):
    content = extract_pdf(pdf_factory([["A", "B", "C"]]))
    blocks = content.pages[0].blocks
    assert [b.index for b in blocks] == [0, 1, 2]
    # Top-to-bottom ordering: each block starts below the previous one.
    assert blocks[0].bbox[1] < blocks[1].bbox[1] < blocks[2].bbox[1]


def test_multiline_block_keeps_line_breaks(pdf_factory):
    content = extract_pdf(pdf_factory([["Line one\nLine two"]]))
    assert content.pages[0].blocks[0].text == "Line one\nLine two"


def test_blank_pdf_warns_about_scanned_document(pdf_factory):
    content = extract_pdf(pdf_factory([[]]))
    assert content.word_count == 0
    assert "scanned" in content.warnings[0]


def test_partially_empty_pages_are_reported(pdf_factory):
    content = extract_pdf(pdf_factory([["Text"], [], ["More"]]))
    assert content.warnings == ["No text found on page(s): 2. They may contain only images."]


def test_corrupt_pdf_raises():
    with pytest.raises(ExtractionError, match="could not be opened"):
        extract_pdf(b"%PDF-1.7\nthis is not really a pdf")


def test_encrypted_pdf_raises(pdf_factory):
    with pytest.raises(ExtractionError, match="password"):
        extract_pdf(pdf_factory([["secret"]], password="pw"))


def test_page_limit(pdf_factory):
    with pytest.raises(ExtractionError, match="limit is 2"):
        extract_pdf(pdf_factory([["a"], ["b"], ["c"]]), max_pages=2)


def test_looks_like_pdf():
    assert looks_like_pdf(b"%PDF-1.4 ...")
    assert not looks_like_pdf(b"PK\x03\x04 docx zip")


def _styled_pdf() -> bytes:
    """One page: a large title, a bold one-line subheading, and body paragraphs."""
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((72, 80), "Big Title", fontsize=22)
    page.insert_text((72, 130), "Bold subheading", fontsize=11, fontname="hebo")
    page.insert_textbox(pymupdf.Rect(72, 160, 520, 260), "Body paragraph one with several words.", fontsize=11)
    page.insert_textbox(pymupdf.Rect(72, 280, 520, 380), "Body paragraph two.", fontsize=11)
    doc.new_page().insert_text((72, 80), "Second page", fontsize=11)
    doc.set_toc([[1, "Introduction", 1], [2, "Details", 2]])
    data = doc.tobytes()
    doc.close()
    return data


def test_headings_are_detected_without_changing_text():
    blocks = extract_pdf(_styled_pdf()).pages[0].blocks
    by_text = {b.text: b for b in blocks}
    assert by_text["Big Title"].role == "heading"
    assert by_text["Big Title"].font_size == 22
    assert by_text["Bold subheading"].role == "heading"
    assert by_text["Body paragraph one with several words."].role == "paragraph"
    assert by_text["Body paragraph two."].role == "paragraph"


def test_long_large_text_is_not_a_heading(pdf_factory):
    doc = pymupdf.open()
    page = doc.new_page()
    long_text = " ".join(["word"] * 30)
    page.insert_textbox(pymupdf.Rect(40, 40, 560, 400), long_text, fontsize=20)
    page.insert_textbox(pymupdf.Rect(40, 420, 560, 800), "small body text " * 20, fontsize=10)
    content = extract_pdf(doc.tobytes())
    assert content.pages[0].blocks[0].role == "paragraph"


def test_outline_is_extracted():
    outline = extract_pdf(_styled_pdf()).outline
    assert [(e.level, e.title, e.page) for e in outline] == [(1, "Introduction", 1), (2, "Details", 2)]


def test_pdf_without_outline_has_empty_outline(pdf_factory):
    assert extract_pdf(pdf_factory([["x"]])).outline == []
