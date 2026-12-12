"""Extract the document's own figures (images and vector diagrams) for slides.

Nothing is generated: figures are rendered straight from the PDF.
- Raster images: each placed image is rendered from its area on the page (this keeps
  clipping/rotation as the reader sees it). Tiny images (icons, logos, bullets) are skipped.
- Vector diagrams (charts, flowcharts drawn with PDF paths): nearby drawing operations
  are clustered; clusters that are large enough and contain several shapes are rendered.
  Page borders/backgrounds (clusters covering most of the page) are ignored.
"""

from pathlib import Path

import pymupdf

MIN_IMAGE_PT = 72  # 1 inch on both sides
MIN_DIAGRAM_PT = 60
MIN_DIAGRAM_AREA_RATIO = 0.03
MAX_AREA_RATIO = 0.85
MIN_DIAGRAM_SHAPES = 3
CLUSTER_GAP_PT = 12
RENDER_ZOOM = 2.0
MAX_FIGURES_PER_PAGE = 4


def _rect_ok(r: pymupdf.Rect, page: pymupdf.Rect, min_side: float) -> bool:
    if r.is_empty or r.width < min_side or r.height < min_side:
        return False
    return (r & page).get_area() / page.get_area() <= MAX_AREA_RATIO


def _image_rects(page: pymupdf.Page) -> list[pymupdf.Rect]:
    rects = []
    for info in page.get_image_info():
        r = pymupdf.Rect(info["bbox"]) & page.rect
        if _rect_ok(r, page.rect, MIN_IMAGE_PT):
            rects.append(r)
    return rects


def _cluster(rects: list[tuple[pymupdf.Rect, int]], gap: float) -> list[tuple[pymupdf.Rect, int]]:
    """Merge rectangles that touch or lie within `gap` of each other."""
    clusters = [(pymupdf.Rect(r), n) for r, n in rects]
    merged = True
    while merged:
        merged = False
        out: list[tuple[pymupdf.Rect, int]] = []
        for r, n in clusters:
            grown = pymupdf.Rect(r.x0 - gap, r.y0 - gap, r.x1 + gap, r.y1 + gap)
            for i, (o, m) in enumerate(out):
                if grown.intersects(o):
                    out[i] = (o | r, m + n)
                    merged = True
                    break
            else:
                out.append((r, n))
        clusters = out
    return clusters


def _diagram_rects(page: pymupdf.Page, exclude: list[pymupdf.Rect]) -> list[pymupdf.Rect]:
    try:
        drawings = page.get_drawings()
    except Exception:
        return []
    # Straight lines have zero width or height; pad them so they still count and merge.
    shapes = []
    for d in drawings:
        r = pymupdf.Rect(d["rect"])
        shapes.append((pymupdf.Rect(r.x0 - 0.5, r.y0 - 0.5, r.x1 + 0.5, r.y1 + 0.5), 1))
    page_area = page.rect.get_area()
    out = []
    for r, count in _cluster(shapes, CLUSTER_GAP_PT):
        r = r & page.rect
        if count < MIN_DIAGRAM_SHAPES or not _rect_ok(r, page.rect, MIN_DIAGRAM_PT):
            continue
        if r.get_area() / page_area < MIN_DIAGRAM_AREA_RATIO:
            continue
        if any(r.intersects(x) for x in exclude):
            continue
        out.append(r)
    return out


def extract_figures(pdf_path: Path, out_dir: Path, pages: range) -> dict[int, list[Path]]:
    """Render figures for the given 1-based pages. Returns page -> PNG paths, in reading order."""
    out_dir.mkdir(parents=True, exist_ok=True)
    result: dict[int, list[Path]] = {}
    with pymupdf.open(pdf_path) as doc:
        for number in pages:
            if not 1 <= number <= doc.page_count:
                continue
            page = doc[number - 1]
            images = _image_rects(page)
            rects = images + _diagram_rects(page, images)
            rects.sort(key=lambda r: (round(r.y0), r.x0))
            paths = []
            for i, rect in enumerate(rects[:MAX_FIGURES_PER_PAGE]):
                pix = page.get_pixmap(matrix=pymupdf.Matrix(RENDER_ZOOM, RENDER_ZOOM), clip=rect, alpha=False)
                path = out_dir / f"p{number:04d}_{i}.png"
                pix.save(path)
                paths.append(path)
            if paths:
                result[number] = paths
    return result
