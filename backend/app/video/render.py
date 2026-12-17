"""Render slide frames with Pillow.

Each content slide is rendered once per narrated sentence, with that sentence
highlighted, so viewers can follow the original text as it is read (the video
equivalent of Listen Mode's highlighting). Text is laid out from the exact sentence
slices; nothing is shortened. If text doesn't fit, the font shrinks.
"""

import os
import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from app.video.planner import Paragraph, Slide, SlidePlan

WIDTH, HEIGHT = 1280, 720
MARGIN_X = 80
TITLE_TOP = 56
BODY_TOP = 170
BODY_BOTTOM = 640
FIGURE_PANEL_X = 760

BG = "#f7f8fb"
ACCENT = "#3b5bdb"
TITLE = "#1e2a5a"
TEXT = "#232b38"
MUTED = "#6b7686"
HIGHLIGHT = "#ffe58f"
PANEL_BORDER = "#dfe3ea"
NOTE_BAR = "#f08c00"
CODE_BG = "#1e2430"
CODE_TEXT = "#e6edf3"
CODE_HIGHLIGHT = "#3d4f7a"

BODY_SIZES = range(32, 17, -2)

_FONT_CANDIDATES = {
    "regular": [
        "C:/Windows/Fonts/segoeui.ttf",
        "C:/Windows/Fonts/arial.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "/usr/share/fonts/dejavu/DejaVuSans.ttf",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/Library/Fonts/Arial.ttf",
    ],
    "mono": [
        "C:/Windows/Fonts/consola.ttf",
        "C:/Windows/Fonts/cour.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf",
        "/usr/share/fonts/dejavu/DejaVuSansMono.ttf",
        "/System/Library/Fonts/Menlo.ttc",
    ],
    "bold": [
        "C:/Windows/Fonts/segoeuib.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf",
        "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
        "/Library/Fonts/Arial Bold.ttf",
    ],
}


@lru_cache(maxsize=64)
def font(weight: str, size: int) -> ImageFont.FreeTypeFont:
    names = {
        "bold": "READLESS_VIDEO_FONT_BOLD",
        "mono": "READLESS_VIDEO_FONT_MONO",
        "regular": "READLESS_VIDEO_FONT",
    }
    override = os.environ.get(names[weight])
    for path in ([override] if override else []) + _FONT_CANDIDATES[weight]:
        if path and Path(path).is_file():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default(size)  # Pillow's bundled scalable font


# ---------------------------------------------------------------- text layout ----


@dataclass
class Run:
    text: str
    sentence_id: int | None
    x: float
    width: float  # width without trailing whitespace


@dataclass
class Line:
    runs: list[Run]
    bold: bool
    gap_before: float
    note: bool = False


def _tokens(paragraph: Paragraph) -> list[tuple[str, int]]:
    return [(m.group(0), s.id) for s in paragraph.sentences for m in re.finditer(r"\S+\s*", s.text)]


def layout(paragraphs: list[Paragraph], max_width: float, size: int) -> tuple[list[Line], float]:
    """Greedy word wrap. Returns lines and total height."""
    lines: list[Line] = []
    line_h = size * 1.4
    height = 0.0
    for pi, para in enumerate(paragraphs):
        f = font("bold" if para.role == "subheading" else "regular", size)
        runs: list[Run] = []
        x = 0.0
        gap = (size * 0.6) if pi else 0.0
        for word, sid in _tokens(para):
            w_full = f.getlength(word)
            w_word = f.getlength(word.rstrip())
            if runs and x + w_word > max_width:
                lines.append(Line(runs, para.role == "subheading", gap, para.role == "note"))
                height += gap + line_h
                gap, runs, x = 0.0, [], 0.0
            runs.append(Run(word, sid, x, w_word))
            x += w_full
        if runs:
            lines.append(Line(runs, para.role == "subheading", gap, para.role == "note"))
            height += gap + line_h
    return lines, height


def fit_body(paragraphs: list[Paragraph], max_width: float, max_height: float) -> tuple[list[Line], int]:
    for size in BODY_SIZES:
        lines, h = layout(paragraphs, max_width, size)
        if h <= max_height:
            return lines, size
    return layout(paragraphs, max_width, BODY_SIZES[-1])[0], BODY_SIZES[-1]


def _wrap_plain(text: str, f: ImageFont.FreeTypeFont, max_width: float, max_lines: int) -> list[str]:
    words, lines, cur = text.split(), [], ""
    for w in words:
        trial = f"{cur} {w}".strip()
        if cur and f.getlength(trial) > max_width:
            lines.append(cur)
            cur = w
        else:
            cur = trial
    if cur:
        lines.append(cur)
    if len(lines) > max_lines:
        lines = lines[:max_lines]
        while lines[-1] and f.getlength(lines[-1] + "…") > max_width:
            lines[-1] = lines[-1][:-1]
        lines[-1] += "…"
    return lines


# ---------------------------------------------------------------- drawing --------


def _draw_runs(
    draw: ImageDraw.ImageDraw, lines: list[Line], x0: float, y0: float, size: int, active: int | None
) -> None:
    line_h = size * 1.4
    y = y0
    pad = 4
    for line in lines:
        y += line.gap_before
        f = font("bold" if line.bold else "regular", size)
        if line.note:  # a coloured bar marks notes, tips and warnings
            draw.rectangle((x0 - 22, y, x0 - 16, y + line_h), fill=NOTE_BAR)
        # Highlight contiguous runs of the active sentence on this line.
        hl = [r for r in line.runs if r.sentence_id == active]
        if hl:
            left = x0 + hl[0].x - pad
            right = x0 + hl[-1].x + hl[-1].width + pad
            draw.rounded_rectangle((left, y + size * 0.08, right, y + size * 1.32), radius=6, fill=HIGHLIGHT)
        for r in line.runs:
            draw.text((x0 + r.x, y + size * 0.12), r.text.rstrip(), font=f, fill=TEXT)
        y += line_h


def _draw_code(draw: ImageDraw.ImageDraw, slide: Slide, active: int | None) -> None:
    """Code on a dark panel, one line per source line; the font shrinks so nothing is cut off."""
    box = (MARGIN_X, BODY_TOP - 10, WIDTH - MARGIN_X, BODY_BOTTOM + 10)
    draw.rounded_rectangle(box, radius=12, fill=CODE_BG)
    lines = [s.text.replace("\t", "    ") for s in slide.code]
    width, height = box[2] - box[0] - 48, box[3] - box[1] - 36
    for size in range(26, 7, -1):
        f = font("mono", size)
        if size * 1.45 * len(lines) <= height and max(f.getlength(line) for line in lines) <= width:
            break
    y = box[1] + 18
    for sentence, line in zip(slide.code, lines, strict=True):
        if sentence.id >= 0 and sentence.id == active:
            draw.rounded_rectangle((box[0] + 12, y, box[2] - 12, y + size * 1.45), radius=6, fill=CODE_HIGHLIGHT)
        draw.text((box[0] + 24, y + size * 0.15), line, font=f, fill=CODE_TEXT)
        y += size * 1.45


def _paste_figure(img: Image.Image, path: Path, box: tuple[int, int, int, int], caption: str) -> None:
    draw = ImageDraw.Draw(img)
    x0, y0, x1, y1 = box
    cap_font = font("regular", 18)
    draw.rounded_rectangle(box, radius=12, fill="white", outline=PANEL_BORDER, width=2)
    inner = (x0 + 16, y0 + 16, x1 - 16, y1 - 48)
    with Image.open(path) as fig:
        fig = fig.convert("RGB")
        fig.thumbnail((inner[2] - inner[0], inner[3] - inner[1]), Image.LANCZOS)
        fx = inner[0] + (inner[2] - inner[0] - fig.width) // 2
        fy = inner[1] + (inner[3] - inner[1] - fig.height) // 2
        img.paste(fig, (fx, fy))
    draw.text(((x0 + x1) / 2, y1 - 26), caption, font=cap_font, fill=MUTED, anchor="mm")


def _chrome(img: Image.Image, plan: SlidePlan, slide: Slide, number: int, total: int) -> None:
    draw = ImageDraw.Draw(img)
    draw.rectangle((0, 0, WIDTH, 8), fill=ACCENT)
    f = font("regular", 18)
    title = _wrap_plain(plan.title, f, 700, 1)[0]
    draw.text((MARGIN_X, HEIGHT - 44), title, font=f, fill=MUTED, anchor="lm")
    right = f"{number} / {total}"
    if slide.pages:
        pages = f"Page {slide.pages[0]}" if len(slide.pages) == 1 else f"Pages {slide.pages[0]}–{slide.pages[-1]}"
        right = f"{pages}  ·  {right}"
    draw.text((WIDTH - MARGIN_X, HEIGHT - 44), right, font=f, fill=MUTED, anchor="rm")
    draw.rectangle((0, HEIGHT - 6, WIDTH, HEIGHT), fill="#e6e9f0")
    draw.rectangle((0, HEIGHT - 6, int(WIDTH * number / max(total, 1)), HEIGHT), fill=ACCENT)


def render_title_slide(plan: SlidePlan, page_range: tuple[int, int], number: int, total: int) -> Image.Image:
    img = Image.new("RGB", (WIDTH, HEIGHT), BG)
    draw = ImageDraw.Draw(img)
    f = font("bold", 56)
    lines = _wrap_plain(plan.title, f, WIDTH - 2 * MARGIN_X, 3)
    y = HEIGHT / 2 - len(lines) * 36 - 30
    for line in lines:
        draw.text((WIDTH / 2, y), line, font=f, fill=TITLE, anchor="mm")
        y += 72
    sub = font("regular", 26)
    if plan.author:
        draw.text((WIDTH / 2, y + 10), plan.author, font=sub, fill=MUTED, anchor="mm")
        y += 44
    a, b = page_range
    draw.text(
        (WIDTH / 2, y + 30),
        f"Pages {a}–{b}" if a != b else f"Page {a}",
        font=font("regular", 22),
        fill=MUTED,
        anchor="mm",
    )
    draw.text(
        (WIDTH / 2, HEIGHT - 90),
        "Original text · ReadLess AI",
        font=font("regular", 18),
        fill=MUTED,
        anchor="mm",
    )
    _chrome(img, plan, Slide(kind="title"), number, total)
    return img


def render_slide(plan: SlidePlan, slide: Slide, number: int, total: int, active: int | None) -> Image.Image:
    """Render a content or figure slide with sentence `active` highlighted."""
    img = Image.new("RGB", (WIDTH, HEIGHT), BG)
    draw = ImageDraw.Draw(img)

    if slide.title:
        tf = font("bold", 42)
        title = slide.title + ("  (continued)" if slide.continued else "")
        lines = _wrap_plain(title, tf, WIDTH - 2 * MARGIN_X, 2)
        title_active = slide.title_sentence is not None and slide.title_sentence.id == active
        y = TITLE_TOP
        for line in lines:
            if title_active:
                w = tf.getlength(line)
                draw.rounded_rectangle((MARGIN_X - 6, y - 2, MARGIN_X + w + 6, y + 54), radius=8, fill=HIGHLIGHT)
            draw.text((MARGIN_X, y), line, font=tf, fill=TITLE)
            y += 54
        draw.rectangle((MARGIN_X, y + 12, MARGIN_X + 64, y + 16), fill=ACCENT)

    if slide.kind == "code":
        _draw_code(draw, slide, active)
    elif slide.kind == "figure" and slide.figure:
        _paste_figure(
            img,
            slide.figure.path,
            (MARGIN_X + 120, BODY_TOP - 20, WIDTH - MARGIN_X - 120, BODY_BOTTOM + 10),
            f"Figure from page {slide.figure.page}",
        )
    else:
        body_right = FIGURE_PANEL_X - 40 if slide.figure else WIDTH - MARGIN_X
        lines, size = fit_body(slide.paragraphs, body_right - MARGIN_X, BODY_BOTTOM - BODY_TOP)
        _draw_runs(draw, lines, MARGIN_X, BODY_TOP, size, active)
        if slide.figure:
            _paste_figure(
                img,
                slide.figure.path,
                (FIGURE_PANEL_X, BODY_TOP - 10, WIDTH - MARGIN_X + 20, BODY_BOTTOM + 10),
                f"From page {slide.figure.page}",
            )

    _chrome(img, plan, slide, number, total)
    return img
