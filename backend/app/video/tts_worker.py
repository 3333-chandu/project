"""Standalone text-to-speech worker, run in a child process by tts.Pyttsx3Engine.

Usage:
    python -m app.video.tts_worker synth <job.json>   # job: {texts, out_dir, voice, rate}
    python -m app.video.tts_worker voices             # prints JSON list of voices

pyttsx3 drives the operating system's own speech engine (SAPI5 on Windows,
NSSpeechSynthesizer on macOS, eSpeak on Linux): free, offline, no API keys.
It runs in its own process because pyttsx3's event loop cannot be safely restarted
inside a long-running server (a second runAndWait() can hang).
"""

import json
import sys
from pathlib import Path


def _engine():
    import pyttsx3

    return pyttsx3.init()


def list_voices() -> list[dict]:
    engine = _engine()
    voices = []
    for v in engine.getProperty("voices"):
        langs = getattr(v, "languages", None) or []
        langs = [x.decode() if isinstance(x, bytes) else str(x) for x in langs]
        voices.append({"id": v.id, "name": v.name, "languages": langs})
    engine.stop()
    return voices


def _queues_files_reliably(engine) -> bool:
    """pyttsx3's eSpeak driver (Linux) keeps only the last of several queued
    save_to_file() calls, so there each file must be written before queuing the next.
    SAPI5 (Windows) and NSSpeech (macOS) handle a whole queue in one runAndWait()."""
    driver = type(getattr(getattr(engine, "proxy", None), "_driver", None)).__module__
    return not driver.endswith(".espeak")


def synthesize(job: dict) -> None:
    engine = _engine()
    if job.get("voice"):
        engine.setProperty("voice", job["voice"])
    engine.setProperty("rate", int(job["rate"]))
    out_dir = Path(job["out_dir"])
    batched = _queues_files_reliably(engine)
    for i, text in enumerate(job["texts"]):
        engine.save_to_file(text, str(out_dir / f"{job.get('prefix', 's')}{i:05d}.wav"))
        if not batched:
            engine.runAndWait()
    if batched:
        engine.runAndWait()
    engine.stop()


def main(argv: list[str]) -> int:
    if len(argv) >= 1 and argv[0] == "voices":
        print(json.dumps(list_voices()))
        return 0
    if len(argv) == 2 and argv[0] == "synth":
        synthesize(json.loads(Path(argv[1]).read_text(encoding="utf-8")))
        return 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
