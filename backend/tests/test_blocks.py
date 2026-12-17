import json

import pymupdf
import pytest

from app.services.blocks import is_note, looks_like_code
from app.services.extraction import EXTRACTOR_VERSION, extract_pdf


def _pdf(draw) -> bytes:
    doc = pymupdf.open()
    draw(doc.new_page())
    return doc.tobytes()


def _blocks(draw):
    return [(b.role, b.text) for b in extract_pdf(_pdf(draw)).pages[0].blocks]


def test_fixed_width_text_is_code_and_keeps_its_layout():
    code = "for item in items:\n    if item > 3:\n        print(item)\n    total += item"

    def draw(page):
        page.insert_text((72, 80), "Loops repeat an action for every item.", fontsize=11)
        page.insert_text((72, 120), code, fontsize=10, fontname="cour")
        page.insert_text((72, 220), "Note: indentation matters.", fontsize=11)

    assert _blocks(draw) == [
        ("paragraph", "Loops repeat an action for every item."),
        ("code", code),
        ("note", "Note: indentation matters."),
    ]


def test_indentation_stored_as_positions_is_recovered():
    def draw(page):
        width = pymupdf.get_text_length("x", fontname="cour", fontsize=10)
        for row, (indent, text) in enumerate([(0, "def f(x):"), (4, "return x"), (None, ""), (0, "f(1)")]):
            if text:
                page.insert_text((72 + indent * width, 100 + row * 13), text, fontsize=10, fontname="cour")

    assert _blocks(draw) == [("code", "def f(x):\n    return x\n\nf(1)")]


@pytest.mark.parametrize(
    "text",
    [
        "int total = 0;\nfor (int i = 0; i < n; i++) {\n  total += i;\n}",
        "import math\nprint(math.pi)",
        "x = 5\ny = x + 2",
        "SELECT name FROM users WHERE id = 1;\nUPDATE users SET name = 'A';",
    ],
)
def test_code_without_a_fixed_width_font(text):
    assert looks_like_code(text)


@pytest.mark.parametrize(
    "text",
    [
        "Plants use light to make food;\nthis process is called photosynthesis.",
        "For this reason we wait:\nthe results arrive later.",
        "If you need help, call us.\nReturn the form by Friday.",
        "Energy (E) equals mass times\nthe speed of light squared.",
        "x = 5",  # one line is not enough to be sure
        "The import of goods rose.\nClass sizes fell in 2020.",
    ],
)
def test_prose_is_not_code(text):
    assert not looks_like_code(text)


@pytest.mark.parametrize(
    "text",
    ["Note: check this.", "NOTE - read first", "Tip: save often", "Warning! Hot surface.", "Important\nDo this.",
     "Please note: closed on Monday", "N.B. the limit is 5", "Note 2: see below", "Key takeaways: rest more"],
)  # fmt: skip
def test_notes_are_recognised(text):
    assert is_note(text)


@pytest.mark.parametrize(
    "text",
    ["Notes", "Noteworthy results: many", "Important people attended.", "Tips are welcome here", "Remember the sea",
     "Note that this is prose.", "The note: it was lost"],
)  # fmt: skip
def test_ordinary_text_is_not_a_note(text):
    assert not is_note(text)


def test_older_documents_are_refreshed_from_the_original(client, settings):
    data = _pdf(lambda page: page.insert_text((72, 100), "x = 1\nprint(x)", fontsize=10, fontname="cour"))
    doc_id = client.post("/api/documents", files={"file": ("c.pdf", data, "application/pdf")}).json()["id"]
    path = settings.data_dir / "documents" / doc_id / "content.json"
    old = json.loads(path.read_text(encoding="utf-8"))
    del old["extractor_version"]
    old["pages"][0]["blocks"][0]["role"] = "paragraph"
    path.write_text(json.dumps(old), encoding="utf-8")

    body = client.get(f"/api/documents/{doc_id}").json()
    assert body["content"]["pages"][0]["blocks"][0]["role"] == "code"
    assert json.loads(path.read_text(encoding="utf-8"))["extractor_version"] == EXTRACTOR_VERSION
