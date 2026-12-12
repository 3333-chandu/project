"""WebVTT captions: one cue per narrated sentence, with its exact original text."""

from dataclasses import dataclass


@dataclass
class Caption:
    start: float
    end: float
    text: str


def _ts(seconds: float) -> str:
    ms = int(round(seconds * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}.{ms:03d}"


def _escape(text: str) -> str:
    # WebVTT treats &, < and > specially; "-->" must never appear inside cue text.
    return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def to_webvtt(captions: list[Caption]) -> str:
    lines = ["WEBVTT", ""]
    for i, c in enumerate(captions, start=1):
        text = " ".join(c.text.split())  # one line per cue; the player wraps it
        if not text:
            continue
        lines += [str(i), f"{_ts(c.start)} --> {_ts(c.end)}", _escape(text), ""]
    return "\n".join(lines)
