import pymupdf
from PIL import Image

from app.video.visuals import extract_figures


def _png(w, h, color):
    pix = pymupdf.Pixmap(pymupdf.csRGB, pymupdf.IRect(0, 0, w, h), False)
    pix.set_rect(pix.irect, color)
    return pix.tobytes("png")


def _build(tmp_path):
    doc = pymupdf.open()
    # Page 1: a photo-like image, a tiny icon, and a page border.
    p1 = doc.new_page()
    p1.insert_image(pymupdf.Rect(72, 300, 372, 500), stream=_png(300, 200, (200, 40, 40)))
    p1.insert_image(pymupdf.Rect(500, 40, 520, 60), stream=_png(20, 20, (0, 0, 0)))  # icon
    p1.draw_rect(pymupdf.Rect(10, 10, 585, 832), color=(0, 0, 0))  # border
    p1.insert_text((72, 80), "Page with a photo")
    # Page 2: a vector "flowchart" (boxes + connecting lines), plus a lone underline.
    p2 = doc.new_page()
    for i in range(3):
        y = 200 + i * 90
        p2.draw_rect(pymupdf.Rect(200, y, 380, y + 50), color=(0, 0, 1), fill=(0.9, 0.9, 1))
        if i:
            p2.draw_line((290, y - 40), (290, y), color=(0, 0, 1))
    p2.draw_line((72, 120), (200, 120))  # underline, not a diagram
    # Page 3: text only.
    doc.new_page().insert_text((72, 80), "Just text")
    path = tmp_path / "f.pdf"
    doc.save(path)
    return path


def test_extracts_images_and_vector_diagrams_only(tmp_path):
    figs = extract_figures(_build(tmp_path), tmp_path / "out", range(1, 4))
    assert sorted(figs) == [1, 2]
    assert len(figs[1]) == 1  # icon and border skipped
    assert len(figs[2]) == 1  # underline skipped

    with Image.open(figs[1][0]) as img:
        # Rendered at 2x: 300x200 pt -> about 600x400 px, and red like the source.
        assert abs(img.width - 600) <= 4 and abs(img.height - 400) <= 4
        r, g, b = img.convert("RGB").getpixel((img.width // 2, img.height // 2))
        assert r > 150 and g < 100

    with Image.open(figs[2][0]) as img:
        # The flowchart spans 180x230 pt.
        assert abs(img.width - 360) <= 10 and abs(img.height - 460) <= 10


def test_respects_page_range(tmp_path):
    figs = extract_figures(_build(tmp_path), tmp_path / "out", range(2, 3))
    assert list(figs) == [2]
