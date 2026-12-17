"""WAV helpers: read clips, trim engine padding, and build one narration timeline.

Building the whole soundtrack ourselves (rather than letting the video library mix many
clips) gives exact, known start/end times for every sentence, which the slide frames
and the WebVTT captions are then aligned to.
"""

import wave
from dataclasses import dataclass
from pathlib import Path

import numpy as np

SAMPLE_RATE = 24000  # the natural video voice's own rate
SILENCE_THRESHOLD = 0.015  # fraction of full scale
TARGET_PEAK = 0.8
KEEP_PAD_S = 0.05  # keep a little room around speech after trimming


def read_wav(path: Path) -> np.ndarray:
    """Read a WAV as mono float32 in [-1, 1] at SAMPLE_RATE."""
    with wave.open(str(path), "rb") as w:
        rate, width, channels = w.getframerate(), w.getsampwidth(), w.getnchannels()
        raw = w.readframes(w.getnframes())
    if width == 2:
        data = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    elif width == 1:
        data = (np.frombuffer(raw, dtype=np.uint8).astype(np.float32) - 128) / 128.0
    elif width == 4:
        data = np.frombuffer(raw, dtype="<i4").astype(np.float32) / 2147483648.0
    else:
        raise ValueError(f"Unsupported WAV sample width: {width}")
    if channels > 1:
        data = data.reshape(-1, channels).mean(axis=1)
    if rate != SAMPLE_RATE and len(data):
        n = int(round(len(data) * SAMPLE_RATE / rate))
        data = np.interp(np.linspace(0, len(data) - 1, n), np.arange(len(data)), data).astype(np.float32)
    return data


def trim_silence(data: np.ndarray) -> np.ndarray:
    """Remove leading/trailing near-silence that speech engines add to each clip."""
    loud = np.flatnonzero(np.abs(data) > SILENCE_THRESHOLD)
    if not len(loud):
        return data  # all silence (e.g. SilentEngine): keep its intended length
    pad = int(KEEP_PAD_S * SAMPLE_RATE)
    return data[max(0, loud[0] - pad) : min(len(data), loud[-1] + pad)]


@dataclass
class Cue:
    """A span of the timeline: a narrated sentence (sentence_id) or silence (None)."""

    start: float
    end: float
    sentence_id: int | None


class Timeline:
    """Accumulates audio and remembers when each piece starts and ends."""

    def __init__(self) -> None:
        self._chunks: list[np.ndarray] = []
        self._samples = 0
        self.cues: list[Cue] = []

    @property
    def duration(self) -> float:
        return self._samples / SAMPLE_RATE

    def add_speech(self, data: np.ndarray, sentence_id: int) -> Cue:
        return self._add(data, sentence_id)

    def add_silence(self, seconds: float) -> Cue:
        return self._add(np.zeros(int(seconds * SAMPLE_RATE), dtype=np.float32), None)

    def _add(self, data: np.ndarray, sentence_id: int | None) -> Cue:
        start = self.duration
        self._chunks.append(data)
        self._samples += len(data)
        cue = Cue(start, self.duration, sentence_id)
        self.cues.append(cue)
        return cue

    def write(self, path: Path) -> None:
        data = np.concatenate(self._chunks) if self._chunks else np.zeros(1, dtype=np.float32)
        peak = float(np.abs(data).max())
        if peak > SILENCE_THRESHOLD:
            data = data * (TARGET_PEAK / peak)  # same loudness whichever voice was used
        pcm = (np.clip(data, -1, 1) * 32767).astype("<i2")
        with wave.open(str(path), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(SAMPLE_RATE)
            w.writeframes(pcm.tobytes())
