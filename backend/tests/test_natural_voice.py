import io
import tarfile
import wave

import numpy as np
import pytest

from app.config import Settings
from app.video.planner import plan_slides
from app.video.render import CODE_BG, CODE_HIGHLIGHT, render_slide
from app.video.text import speakable_code
from app.video.tts import NaturalEngine, Pyttsx3Engine, SilentEngine, TTSError, get_engine
from app.voice import download
from app.voice.engine import NaturalVoices
from tests.test_video_planner import block, content

CODE = "total = 0\nfor item in items:\n    total += item\n\nprint(total)"


# --- voices --------------------------------------------------------------------------


class FakeVoices(NaturalVoices):
    """Both models 'installed', producing a tone instead of loading anything."""

    def __init__(self):
        super().__init__("unused")
        self.calls = []

    def voices(self, model):
        from app.voice.engine import VOICES

        return [v for v in VOICES if v.model == model]

    def speak(self, text, voice, rate=1.0):
        self.calls.append((text, voice.id, rate))
        return np.sin(np.linspace(0, 900, 12000)).astype(np.float32) * 0.5, 24000


def test_engine_choice(tmp_path):
    none, fake = NaturalVoices(tmp_path), FakeVoices()
    assert isinstance(get_engine(Settings(tts_engine="silent"), fake), SilentEngine)
    assert isinstance(get_engine(Settings(tts_engine="system"), fake), Pyttsx3Engine)
    assert isinstance(get_engine(Settings(tts_engine="auto"), fake), NaturalEngine)
    assert isinstance(get_engine(Settings(tts_engine="auto"), none), Pyttsx3Engine)  # not installed


def test_natural_engine_defaults_to_the_most_natural_voice(tmp_path):
    fake = FakeVoices()
    engine = NaturalEngine(fake, system=SilentEngine())
    assert [v.id for v in engine.list_voices()][0] == "natural:video:3"
    assert engine.list_voices()[-1].id == "silent"
    done = []
    paths = engine.synthesize(["One.", "Two."], tmp_path, voice=None, rate=1.25, progress=done.append)
    assert fake.calls == [("One.", "natural:video:3", 1.25), ("Two.", "natural:video:3", 1.25)]
    assert done == [1, 2] and all(p.stat().st_size > 1000 for p in paths)

    engine.synthesize(["Three."], tmp_path / "b", voice="silent", rate=1, progress=None)
    assert len(fake.calls) == 2  # the system voice was used
    with pytest.raises(TTSError):
        engine.synthesize(["x"], tmp_path, voice="natural:video:999", rate=1)


def test_speech_is_remembered_and_bounded():
    voices = FakeVoices()
    voices._cache_size = 2
    v = voices.voices("listen")[0]
    first = voices.speak_wav("Hello.", v)
    assert first[:4] == b"RIFF" and voices.speak_wav("Hello.", v) is first and len(voices.calls) == 1
    voices.speak_wav("B", v)
    voices.speak_wav("C", v)
    voices.speak_wav("Hello.", v)
    assert len(voices.calls) == 4  # the oldest entry had been dropped


def test_speech_api(client, settings):
    from app.api.deps import get_natural_voices

    client.app.dependency_overrides[get_natural_voices] = FakeVoices
    # Off when the server is set to another engine.
    assert client.get("/api/tts/listen-voices").json() == []
    assert client.post("/api/tts/speech", json={"text": "Hi", "voice": "natural:listen:0"}).status_code == 404

    settings.tts_engine = "auto"
    voices = client.get("/api/tts/listen-voices").json()
    assert voices and all(v["id"].startswith("natural:listen:") for v in voices)
    res = client.post("/api/tts/speech", json={"text": "Hi there.", "voice": voices[0]["id"]})
    assert res.status_code == 200 and res.headers["content-type"] == "audio/wav"
    with wave.open(io.BytesIO(res.content)) as w:
        assert w.getnframes() > 0
    # Voices too slow for live speech are refused, and passages are limited in length.
    assert client.post("/api/tts/speech", json={"text": "Hi", "voice": "natural:video:3"}).status_code == 404
    assert client.post("/api/tts/speech", json={"text": "x" * 1001, "voice": voices[0]["id"]}).status_code == 422


# --- installing ----------------------------------------------------------------------


def _archive(path, names):
    with tarfile.open(path, "w:bz2") as tar:
        for name in names:
            info = tarfile.TarInfo(name)
            info.size = 1
            tar.addfile(info, io.BytesIO(b"x"))


def test_install_checks_the_file_first(tmp_path):
    import hashlib

    archive = tmp_path / "v.tar.bz2"
    _archive(archive, ["voice/model.onnx"])
    good = download.Package("voice", hashlib.sha256(archive.read_bytes()).hexdigest(), 1, "model.onnx")
    bad = download.Package("voice", "0" * 64, 1, "model.onnx")
    with pytest.raises(download.DownloadError, match="Nothing was installed"):
        download.install_archive(archive, tmp_path / "models", bad)
    assert not (tmp_path / "models").exists()
    download.install_archive(archive, tmp_path / "models", good)
    assert (tmp_path / "models" / "voice" / "model.onnx").is_file()


def test_install_refuses_paths_outside_the_folder(tmp_path):
    import hashlib

    archive = tmp_path / "v.tar.bz2"
    _archive(archive, ["voice/model.onnx", "../../escaped.txt"])
    package = download.Package("voice", hashlib.sha256(archive.read_bytes()).hexdigest(), 1, "model.onnx")
    with pytest.raises(tarfile.TarError):
        download.install_archive(archive, tmp_path / "a" / "models", package)
    assert not list(tmp_path.rglob("escaped.txt"))


# --- code and notes in videos ----------------------------------------------------------


def _plan(**kwargs):
    c = content(
        [block(0, "Loops", "heading"), block(1, "Read this."), block(2, CODE, "code"), block(3, "Note: done.", "note")]
    )
    return plan_slides(c, doc_title="Doc", **kwargs)


def test_code_is_announced_and_shown_by_default():
    plan = _plan()
    assert [s.spoken for s in plan.sentences] == ["Loops", "Read this.", "Code example, 4 lines.", "Note: done."]
    code = next(s for s in plan.slides if s.kind == "code")
    assert "\n".join(line.text for line in code.code) == CODE  # shown exactly, with indentation
    assert code.title == "Loops"
    assert plan.slides[-1].paragraphs[0].role == "note"


def test_code_is_read_line_by_line_when_asked():
    plan = _plan(read_code=True)
    code = next(s for s in plan.slides if s.kind == "code")
    assert [s.spoken for s in code.sentences] == [
        "total equals 0", "for item in items", "total plus equals item", "print, total",
    ]  # fmt: skip
    assert code.sentences[2].caption == "total += item"
    assert [s.id for s in plan.sentences] == list(range(len(plan.sentences)))


def test_long_code_spreads_over_slides():
    long = "\n".join(f"x{i} = {i}" for i in range(40))
    plan = plan_slides(content([block(0, long, "code")]), doc_title="Doc")
    code = [s for s in plan.slides if s.kind == "code"]
    assert [len(s.code) for s in code] == [16, 16, 8]
    assert "\n".join(line.text for s in code for line in s.code) == long


def test_code_slide_highlights_the_line_being_read():
    plan = _plan(read_code=True)
    number, slide = next((i, s) for i, s in enumerate(plan.slides) if s.kind == "code")
    rgb = lambda c: tuple(int(c[i : i + 2], 16) for i in (1, 3, 5))  # noqa: E731
    count = lambda img, c: sum(n for n, px in img.getcolors(1 << 24) if px == rgb(c))  # noqa: E731
    plain = render_slide(plan, slide, number + 1, 4, active=None)
    lit = render_slide(plan, slide, number + 1, 4, active=slide.sentences[1].id)
    assert count(plain, CODE_BG) > 200_000 and count(plain, CODE_HIGHLIGHT) == 0
    assert count(lit, CODE_HIGHLIGHT) > 5_000


@pytest.mark.parametrize(
    ("line", "spoken"),
    [
        ("if x >= 10 && y != 3 {", "if x greater than or equal to 10 and y not equals 3"),
        ("# add them up", "comment, add them up"),
        ("user.first_name = 'Ada'", "user dot first name equals 'Ada'"),
        ("}", ""),
    ],
)
def test_speakable_code(line, spoken):
    assert speakable_code(line) == spoken


# --- the real voices (only where they are installed) ------------------------------------


@pytest.mark.parametrize("model", ["listen", "video"])
def test_real_voice_speaks_every_word(model):
    voices = NaturalVoices(Settings().resolved_models_dir)
    if not voices.voices(model):
        pytest.skip("natural voice not installed")
    voice = voices.voices(model)[0]
    short, rate = voices.speak("The file reflows.", voice)
    longer, _ = voices.speak("The PDF file reflows in HTML and zorbification.", voice)
    assert np.abs(short).max() > 0.05
    # Unusual words must be spoken, not skipped (as sherpa-onnx 2 does).
    assert len(longer) - len(short) > 1.2 * rate
