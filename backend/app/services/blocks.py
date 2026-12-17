"""Recognise code and notes among extracted text blocks.

Code   - text set in a fixed-width font, or several lines that look like programming code.
Notes  - blocks that start with a label such as "Note:", "Tip:" or "Warning:".

These are hints about how to show and narrate a block. The wording is never changed; for
code, the layout (line breaks and indentation) is also recovered from the page, because
PDFs often store indentation as positions rather than spaces.
"""

import re

_MONO_FLAG = 8  # PyMuPDF span flag bit for fixed-width fonts
_MONO_FONT = re.compile(
    r"courier|consol|menlo|monaco|\bmono|mono\b|monospace|typewriter|inconsolata|firacode|cmtt", re.I
)
MONO_SHARE = 0.8  # share of characters that must be fixed-width

_NOTE = re.compile(
    r"^\W{0,3}(?:(?:please|side)\s+)?(?:notes?|tips?|hints?|warning|caution|important|remember|key\s+(?:point|takeaway)s?"
    r"|takeaways?|n\.?b\.?)\b(?:\s+\d+)?\s*(?:[:!–—]|\.\s|-\s|\n)\s*\S",
    re.I,
)

# Signs that a line is code. Ordinary prose rarely matches any of them.
_CODE_LINE = re.compile(
    r"""(?:[;{}]\s*$)                                        # ends with ; { }
      | (?:^\s*(?:def|class|for|while|if|elif|else|try|except|with)\b.*:\s*$)   # Python blocks
      | (?:^\s*(?:import\s+[\w.]+|from\s+[\w.]+\s+import\b|return\b.*[\w)\]]$|print\s*\())
      | (?:^\s*(?:const|let|var|function|public|private|static|void|int|float|double|String|char)\s+\w+.*[=({;])
      | (?:^\s*[\w.\[\]'"]+\s*(?:[-+*/|&%]?=|:=|==|!=)\s*\S.*$)  # assignment
      | (?:^\s*(?:SELECT\s.+\sFROM\s|INSERT\s+INTO\s|UPDATE\s+\w+\s+SET\s|CREATE\s+TABLE\s))
      | (?:^\s*(?:\$\s|>>>\s|\#include\b|//|/\*|</?\w+[^>]*>\s*$))
      | (?:^\s*[\w.]+\([^()]*\)\s*$)                          # a bare call""",
    re.X,
)
_CODE_LINES_SHARE = 0.6


def is_mono(span: dict) -> bool:
    return bool(span.get("flags", 0) & _MONO_FLAG) or bool(_MONO_FONT.search(span.get("font", "")))


def looks_like_code(text: str) -> bool:
    """For code that is not in a fixed-width font. Needs at least two lines to be sure."""
    lines = [line for line in text.split("\n") if line.strip()]
    if len(lines) < 2:
        return False
    return sum(bool(_CODE_LINE.search(line)) for line in lines) / len(lines) >= _CODE_LINES_SHARE


def is_note(text: str) -> bool:
    return bool(_NOTE.match(text))


def code_layout(lines: list[dict]) -> str:
    """Rebuild code text with its visual line breaks, gaps and indentation."""
    pieces = []  # (y, x, char width, text)
    for line in lines:
        text = "".join(s.get("text", "") for s in line.get("spans", []))
        if not text.strip():
            continue
        x0, y0, x1, y1 = line["bbox"]
        pieces.append(((y0 + y1) / 2, x0, (x1 - x0) / max(1, len(text)), y1 - y0, text))
    if not pieces:
        return ""
    char = sorted(p[2] for p in pieces)[len(pieces) // 2] or 1.0
    height = sorted(p[3] for p in pieces)[len(pieces) // 2]
    left = min(p[1] for p in pieces)
    rows: list[list[tuple]] = []
    for piece in sorted(pieces, key=lambda p: p[0]):
        if rows and abs(piece[0] - rows[-1][0][0]) < height * 0.4:
            rows[-1].append(piece)  # same visual line, split by a wide gap
        else:
            rows.append([piece])
    out = []
    for i, row in enumerate(rows):
        if i and row[0][0] - rows[i - 1][0][0] > height * 1.9:
            out.append("")  # a blank line in the source
        text = ""
        for _y, x, _c, _h, part in sorted(row, key=lambda p: p[1]):
            column = round((x - left) / char)
            text += " " * max(1 if text else 0, column - len(text)) + part
        out.append(text.rstrip())
    return "\n".join(out)
