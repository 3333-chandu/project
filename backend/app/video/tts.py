"""Text-to-speech engines for video narration.

Browser SpeechSynthesis (used by Listen Mode) cannot be recorded to a file, so videos
are narrated on the server. Engines implement one small interface, so voices can be added
without touching the pipeline.

- NaturalEngine: the downloaded natural voices, plus the system voices as alternatives.
- Pyttsx3Engine: the operating system's built-in voices. Free and offline.
- SilentEngine: silence of a realistic length. Used by tests and for previews on
  machines without any speech engine.
"""

import json
import subprocess
import sys
import tempfile
import wave
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from app.config import BACKEND_ROOT, Settings
from app.voice.engine import PREFIX, NaturalVoices, VoiceError, wav_bytes

BASE_WPM = 175  # words per minute at rate 1.0
BATCH_SIZE = 40  # utterances per worker process (bounded runtime, regular progress)
WORKER_TIMEOUT_S = 300


class TTSError(Exception):
    """Narration failed. The message is safe to show to users."""


@dataclass
class Voice:
    id: str
    name: str
    languages: list[str]


class TTSEngine(Protocol):
    name: str

    def list_voices(self) -> list[Voice]: ...

    def synthesize(
        self,
        texts: list[str],
        out_dir: Path,
        *,
        voice: str | None,
        rate: float,
        progress: Callable[[int], None] | None = None,
    ) -> list[Path]:
        """Write one WAV per text, in order. `progress(n_done)` is called as batches finish."""
        ...


def _run_worker(args: list[str], timeout: float) -> subprocess.CompletedProcess:
    return subprocess.run(
        [sys.executable, "-m", "app.video.tts_worker", *args],
        cwd=BACKEND_ROOT,
        capture_output=True,
        text=True,
        timeout=timeout,
    )


class Pyttsx3Engine:
    name = "system"

    def list_voices(self) -> list[Voice]:
        try:
            proc = _run_worker(["voices"], timeout=60)
            if proc.returncode != 0:
                return []
            return [Voice(**v) for v in json.loads(proc.stdout)]
        except (OSError, subprocess.SubprocessError, ValueError):
            return []

    def synthesize(self, texts, out_dir, *, voice, rate, progress=None):
        out_dir.mkdir(parents=True, exist_ok=True)
        paths: list[Path] = []
        for start in range(0, len(texts), BATCH_SIZE):
            batch = texts[start : start + BATCH_SIZE]
            prefix = f"b{start:05d}_"
            job = {"texts": batch, "out_dir": str(out_dir), "voice": voice, "rate": BASE_WPM * rate, "prefix": prefix}
            with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, dir=out_dir, encoding="utf-8") as f:
                json.dump(job, f)
            try:
                proc = _run_worker(["synth", f.name], timeout=WORKER_TIMEOUT_S)
            except subprocess.TimeoutExpired as exc:
                raise TTSError("Narration timed out. Try a shorter page range.") from exc
            except OSError as exc:
                raise TTSError("Could not start the speech engine.") from exc
            finally:
                Path(f.name).unlink(missing_ok=True)
            batch_paths = [out_dir / f"{prefix}{i:05d}.wav" for i in range(len(batch))]
            if proc.returncode != 0 or not all(p.is_file() and p.stat().st_size > 44 for p in batch_paths):
                detail = (proc.stderr or "").strip().splitlines()[-1:] or ["no output"]
                raise TTSError(
                    "The system speech engine failed to produce audio "
                    f"({detail[0][:200]}). On Linux, install eSpeak NG (e.g. 'apt install espeak-ng')."
                )
            paths.extend(batch_paths)
            if progress:
                progress(len(paths))
        return paths


class SilentEngine:
    """Writes silence with the duration the text would take to speak."""

    name = "silent"
    SAMPLE_RATE = 22050

    def list_voices(self) -> list[Voice]:
        return [Voice(id="silent", name="Silent (no speech engine)", languages=[])]

    def synthesize(self, texts, out_dir, *, voice, rate, progress=None):
        out_dir.mkdir(parents=True, exist_ok=True)
        paths = []
        for i, text in enumerate(texts):
            seconds = max(0.4, len(text.split()) / (BASE_WPM * rate / 60))
            path = out_dir / f"s{i:05d}.wav"
            with wave.open(str(path), "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(self.SAMPLE_RATE)
                w.writeframes(b"\x00\x00" * int(seconds * self.SAMPLE_RATE))
            paths.append(path)
        if progress:
            progress(len(paths))
        return paths


class NaturalEngine:
    """Natural voices first (the default is the most natural one), then the system voices."""

    name = "natural"

    def __init__(self, natural: NaturalVoices, system: TTSEngine | None = None):
        self.natural = natural
        self.system = system or Pyttsx3Engine()

    def _natural_voices(self):
        return self.natural.voices("video") + self.natural.voices("listen")

    def list_voices(self) -> list[Voice]:
        labels = {"video": "most natural, slower to make", "listen": "natural, quick to make"}
        own = [Voice(v.id, f"{v.name} ({labels[v.model]})", [v.language]) for v in self._natural_voices()]
        return own + self.system.list_voices()

    def synthesize(self, texts, out_dir, *, voice, rate, progress=None):
        if voice and not voice.startswith(f"{PREFIX}:"):
            return self.system.synthesize(texts, out_dir, voice=voice, rate=rate, progress=progress)
        chosen = self.natural.find(voice) if voice else next(iter(self._natural_voices()), None)
        if chosen is None:
            raise TTSError("The natural voice is not installed. Choose another narrator.")
        out_dir.mkdir(parents=True, exist_ok=True)
        paths = []
        for i, text in enumerate(texts):
            try:
                samples, sample_rate = self.natural.speak(text, chosen, rate)
            except VoiceError as exc:
                raise TTSError(str(exc)) from exc
            path = out_dir / f"n{i:05d}.wav"
            path.write_bytes(wav_bytes(samples, sample_rate))
            paths.append(path)
            if progress:
                progress(len(paths))  # also lets a cancelled video stop between sentences
        return paths


def get_engine(settings: Settings, natural: NaturalVoices) -> TTSEngine:
    if settings.tts_engine == "silent":
        return SilentEngine()
    installed = bool(natural.voices("video") or natural.voices("listen"))
    if settings.tts_engine == "natural" or (settings.tts_engine == "auto" and installed):
        return NaturalEngine(natural)
    return Pyttsx3Engine()
