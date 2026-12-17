"""Natural voices, run offline with sherpa-onnx.

Two models, chosen by what each is used for:
- "listen": Piper. Several times faster than real time on a laptop, so it can speak live.
- "video":  Kokoro. Sounds the most natural, but is slower than real time on a laptop,
            so it is only offered for videos, which are made in the background.

sherpa-onnx must stay below version 2: that release dropped the pronunciation fallback and
silently skips words missing from its dictionary, which would break "read exactly as written".
"""

import io
import threading
import wave
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from app.video.audio import trim_silence
from app.voice.download import PACKAGES, is_installed

PREFIX = "natural"


@dataclass(frozen=True)
class NaturalVoice:
    model: str  # key in PACKAGES
    speaker: int
    name: str
    language: str = "en-US"

    @property
    def id(self) -> str:
        return f"{PREFIX}:{self.model}:{self.speaker}"


# Speaker numbers are fixed by the model files.
VOICES = [
    NaturalVoice("listen", 12, "Voice 1, higher"),
    NaturalVoice("listen", 0, "Voice 2, higher"),
    NaturalVoice("listen", 3, "Voice 3, lower"),
    NaturalVoice("listen", 21, "Voice 4, lower"),
    NaturalVoice("video", 3, "Heart"),
    NaturalVoice("video", 2, "Bella"),
    NaturalVoice("video", 16, "Michael"),
    NaturalVoice("video", 14, "Fenrir"),
    NaturalVoice("video", 21, "Emma", "en-GB"),
    NaturalVoice("video", 26, "George", "en-GB"),
]


class VoiceError(Exception):
    """Speech could not be produced. The message is safe to show to users."""


class NaturalVoices:
    def __init__(self, models_dir: Path, threads: int = 4, cache_size: int = 64):
        self.models_dir = Path(models_dir)
        self.threads = threads
        self._models: dict[str, object] = {}
        self._locks = {key: threading.Lock() for key in PACKAGES}
        self._cache: OrderedDict[tuple[str, str], bytes] = OrderedDict()
        self._cache_size = cache_size
        self._cache_lock = threading.Lock()

    def voices(self, model: str) -> list[NaturalVoice]:
        return [v for v in VOICES if v.model == model] if is_installed(self.models_dir, model) else []

    def find(self, voice_id: str) -> NaturalVoice | None:
        return next((v for key in PACKAGES for v in self.voices(key) if v.id == voice_id), None)

    def _load(self, key: str):
        if key not in self._models:
            import sherpa_onnx as so

            package = PACKAGES[key]
            folder = self.models_dir / package.name
            shared = {"model": str(folder / package.model_file), "tokens": str(folder / "tokens.txt"),
                      "data_dir": str(folder / "espeak-ng-data")}  # fmt: skip
            if key == "video":
                model = so.OfflineTtsKokoroModelConfig(
                    **shared,
                    voices=str(folder / "voices.bin"),
                    lexicon=f"{folder / 'lexicon-us-en.txt'},{folder / 'lexicon-zh.txt'}",
                )
                config = so.OfflineTtsModelConfig(kokoro=model, num_threads=self.threads)
            else:
                model = so.OfflineTtsVitsModelConfig(**shared)
                config = so.OfflineTtsModelConfig(vits=model, num_threads=self.threads)
            self._models[key] = so.OfflineTts(so.OfflineTtsConfig(model=config, max_num_sentences=1))
        return self._models[key]

    def speak(self, text: str, voice: NaturalVoice, rate: float = 1.0) -> tuple[np.ndarray, int]:
        """Speech as mono float32 samples and their sample rate."""
        with self._locks[voice.model]:
            try:
                audio = self._load(voice.model).generate(text, sid=voice.speaker, speed=rate)
            except Exception as exc:
                raise VoiceError("The natural voice could not be started.") from exc
        samples = np.asarray(audio.samples, dtype=np.float32)
        if not len(samples):
            # Text with nothing to pronounce (for example "***"): a short pause.
            samples = np.zeros(int(audio.sample_rate or 22050) // 3, dtype=np.float32)
        return samples, int(audio.sample_rate or 22050)

    def speak_wav(self, text: str, voice: NaturalVoice) -> bytes:
        """Trimmed speech as a WAV file, remembered so replays and prefetching are instant."""
        key = (voice.id, text)
        with self._cache_lock:
            if key in self._cache:
                self._cache.move_to_end(key)
                return self._cache[key]
        samples, sample_rate = self.speak(text, voice)
        data = wav_bytes(trim_silence(samples), sample_rate)
        with self._cache_lock:
            self._cache[key] = data
            while len(self._cache) > self._cache_size:
                self._cache.popitem(last=False)
        return data


def wav_bytes(samples: np.ndarray, sample_rate: int) -> bytes:
    buffer = io.BytesIO()
    with wave.open(buffer, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sample_rate)
        w.writeframes((np.clip(samples, -1, 1) * 32767).astype("<i2").tobytes())
    return buffer.getvalue()
