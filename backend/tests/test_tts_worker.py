"""The TTS worker drives pyttsx3; here pyttsx3 is replaced by fakes that mimic its drivers."""

import sys
import types

import pytest

from app.video import tts_worker


def _fake_pyttsx3(monkeypatch, driver_module: str):
    """A pyttsx3 stand-in. The 'espeak' variant reproduces the real driver's bug:
    of several queued save_to_file() calls, only the last one is written."""
    queued: list[tuple[str, str]] = []

    driver_cls = type("Driver", (), {"__module__": driver_module})

    class Engine:
        def __init__(self):
            self.proxy = types.SimpleNamespace(_driver=driver_cls())
            self.props = {}

        def setProperty(self, k, v):  # noqa: N802 (pyttsx3 API name)
            self.props[k] = v

        def getProperty(self, k):  # noqa: N802
            return [types.SimpleNamespace(id="v1", name="Voice One", languages=[b"en"])] if k == "voices" else None

        def save_to_file(self, text, path):
            queued.append((text, path))

        def runAndWait(self):  # noqa: N802
            items = queued[-1:] if driver_module.endswith(".espeak") else list(queued)
            for text, path in items:
                with open(path, "w", encoding="utf-8") as f:
                    f.write(text)
            queued.clear()

        def stop(self):
            pass

    monkeypatch.setitem(sys.modules, "pyttsx3", types.SimpleNamespace(init=Engine))


@pytest.mark.parametrize("driver", ["pyttsx3.drivers.sapi5", "pyttsx3.drivers.espeak", "pyttsx3.drivers.nsss"])
def test_every_sentence_gets_its_own_file(tmp_path, monkeypatch, driver):
    _fake_pyttsx3(monkeypatch, driver)
    texts = ["First.", "Second.", "Third."]
    tts_worker.synthesize({"texts": texts, "out_dir": str(tmp_path), "voice": "v1", "rate": 175, "prefix": "b_"})
    assert [(tmp_path / f"b_{i:05d}.wav").read_text(encoding="utf-8") for i in range(3)] == texts


def test_voice_listing_decodes_languages(monkeypatch):
    _fake_pyttsx3(monkeypatch, "pyttsx3.drivers.espeak")
    assert tts_worker.list_voices() == [{"id": "v1", "name": "Voice One", "languages": ["en"]}]


def test_cli_usage(monkeypatch, capsys):
    assert tts_worker.main(["nonsense"]) == 2
