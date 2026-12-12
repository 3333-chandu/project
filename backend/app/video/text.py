"""Text helpers shared by the video pipeline.

Mirrors the frontend's display rules (frontend/src/lib/text.js) so a video shows and
speaks exactly what Read/Listen modes show. Nothing here adds, removes or rewords text.
"""

import re

_LETTER_HYPHEN_END = re.compile(r"[^\W\d_]-$")
# A sentence: anything up to terminal punctuation (plus closing quotes/brackets) and the
# whitespace after it, or the remainder of the text.
_SENTENCE = re.compile(r"[^.!?…]*(?:[.!?…]+[\"'’”)\]]*|$)\s*")

MAX_SENTENCE_CHARS = 250
MIN_SENTENCE_CHARS = 12


def reflow(text: str) -> str:
    """Join the visual line breaks inside a paragraph (same rule as the frontend)."""
    lines = text.split("\n")
    out = lines[0] if lines else ""
    for line in lines[1:]:
        line = line.lstrip()
        if not line:
            continue
        if _LETTER_HYPHEN_END.search(out) and line[:1].islower():
            out += line
        else:
            out += " " + line
    return out


def _split_long(text: str, start: int, end: int, limit: int) -> list[tuple[int, int]]:
    out = []
    s = start
    while end - s > limit:
        window = text[s : s + limit]
        cut = max(window.rfind(", "), window.rfind("; "))
        cut = cut + 2 if cut > limit // 2 else window.rfind(" ") + 1
        if cut <= 0:
            cut = limit
        out.append((s, s + cut))
        s += cut
    out.append((s, end))
    return out


def split_sentences(text: str, limit: int = MAX_SENTENCE_CHARS) -> list[str]:
    """Split text into narration units that concatenate back to exactly `text`.

    Units are sentences; very long sentences are split at commas/spaces and very short
    fragments (e.g. after "e.g.") are merged into the following unit.
    """
    ranges: list[tuple[int, int]] = []
    for m in _SENTENCE.finditer(text):
        if m.end() > m.start():
            ranges.extend(_split_long(text, m.start(), m.end(), limit))

    merged: list[list[int]] = []
    for s, e in ranges:
        if (
            merged
            and len(text[merged[-1][0] : merged[-1][1]].strip()) < MIN_SENTENCE_CHARS
            and e - merged[-1][0] <= limit
        ):
            merged[-1][1] = e
        else:
            merged.append([s, e])
    # A tiny final fragment joins the previous unit.
    if len(merged) > 1 and len(text[merged[-1][0] : merged[-1][1]].strip()) < MIN_SENTENCE_CHARS:
        tail = merged.pop()
        merged[-1][1] = tail[1]
    return [text[s:e] for s, e in merged]
