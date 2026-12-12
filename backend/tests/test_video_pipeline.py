import sys
import wave

import numpy as np
import pymupdf
import pytest

from app.schemas import DocumentDetail
from app.services.extraction import extract_pdf
from app.video.audio import SAMPLE_RATE, Timeline, read_wav, trim_silence
from app.video.captions import Caption, to_webvtt
from app.video.pipeline import PipelineError, VideoOptions, generate_video
from app.video.planner import plan_slides
from app.video.render import (
    BODY_BOTTOM,
    BODY_TOP,
    FIGURE_PANEL_X,
    HEIGHT,
    WIDTH,
    fit_body,
    layout,
    render_slide,
    render_title_slide,
)
from app.video.tts import Pyttsx3Engine, SilentEngine


def _write_wav(path, data, rate=SAMPLE_RATE, channels=1):
    pcm = (np.clip(data, -1, 1) * 32767).astype("<i2")
    if channels == 2:
        pcm = np.repeat(pcm, 2)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(channels)
        w.setsampwidth(2)
        w.setframerate(rate)
        w.writeframes(pcm.tobytes())


# --- audio ---------------------------------------------------------------------------


def test_trim_silence_removes_engine_padding(tmp_path):
    tone = 0.5 * np.sin(np.linspace(0, 400 * np.pi, SAMPLE_RATE // 2))
    data = np.concatenate([np.zeros(SAMPLE_RATE), tone, np.zeros(SAMPLE_RATE)]).astype(np.float32)
    trimmed = trim_silence(data)
    assert 0.5 <= len(trimmed) / SAMPLE_RATE <= 0.65


def test_read_wav_converts_rate_and_channels(tmp_path):
    path = tmp_path / "s.wav"
    _write_wav(path, np.full(44100, 0.25), rate=44100, channels=2)
    data = read_wav(path)
    assert abs(len(data) - SAMPLE_RATE) <= 1
    assert abs(float(data.mean()) - 0.25) < 0.01


def test_timeline_tracks_exact_cue_times(tmp_path):
    t = Timeline()
    a = t.add_speech(np.zeros(SAMPLE_RATE, dtype=np.float32), 0)
    t.add_silence(0.5)
    b = t.add_speech(np.zeros(SAMPLE_RATE // 2, dtype=np.float32), 1)
    assert (a.start, a.end) == (0.0, 1.0)
    assert (b.start, b.end) == (1.5, 2.0)
    t.write(tmp_path / "out.wav")
    with wave.open(str(tmp_path / "out.wav")) as w:
        assert w.getnframes() == 2 * SAMPLE_RATE


# --- captions ------------------------------------------------------------------------


def test_webvtt_format_and_escaping():
    vtt = to_webvtt([Caption(0, 1.5, "A < B & C"), Caption(61.25, 3725.5, "Line\nbreak")])
    assert vtt.startswith("WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.500\nA &lt; B &amp; C\n")
    assert "00:01:01.250 --> 01:02:05.500\nLine break" in vtt


# --- rendering -----------------------------------------------------------------------


def _doc(pages, title="Test Doc"):
    doc = pymupdf.open()
    for paras in pages:
        page = doc.new_page()
        y = 72
        for text, size in paras:
            page.insert_textbox(pymupdf.Rect(72, y, 523, y + 200), text, fontsize=size)
            y += 220
    data = doc.tobytes()
    content = extract_pdf(data)
    detail = DocumentDetail(
        id="a" * 32,
        filename="t.pdf",
        file_type="pdf",
        size_bytes=len(data),
        page_count=content.page_count,
        word_count=content.word_count,
        title=title,
        created_at="2026-01-01T00:00:00Z",
        content=content,
    )
    return detail, data


def test_render_slide_highlights_only_the_active_sentence():
    detail, _ = _doc([[("Heading", 20), ("One sentence here. Another one there.", 11)]])
    plan = plan_slides(detail.content, doc_title="Doc")
    slide = plan.slides[1]
    body_ids = [s.id for p in slide.paragraphs for s in p.sentences]
    plain = np.asarray(render_slide(plan, slide, 2, 2, active=None))
    lit = np.asarray(render_slide(plan, slide, 2, 2, active=body_ids[0]))
    assert plain.shape == (HEIGHT, WIDTH, 3)

    # Highlight colour (#ffe58f) appears only when a sentence is active.
    def yellow(a):
        return np.all(np.abs(a.astype(int) - [255, 229, 143]) < 6, axis=-1).sum()

    assert yellow(plain) == 0
    assert yellow(lit) > 2000


def test_long_text_shrinks_to_fit():
    text = " ".join(["Plenty of words to fill the slide."] * 17)  # ~600 chars, a full slide
    detail, _ = _doc([[(text, 9)]])
    plan = plan_slides(detail.content, doc_title="Doc")
    slide = plan.slides[1]
    narrow = FIGURE_PANEL_X - 40 - 80  # body width when a figure is shown
    lines, size = fit_body(slide.paragraphs, narrow, BODY_BOTTOM - BODY_TOP)
    assert size < 32  # had to shrink
    _, height = layout(slide.paragraphs, narrow, size)
    assert height <= BODY_BOTTOM - BODY_TOP  # and now fits
    # Every word is still laid out, in order.
    laid_out = "".join(r.text for line in lines for r in line.runs)
    assert laid_out.split() == "".join(s.text for s in slide.sentences).split()
    assert render_slide(plan, slide, 2, 2, active=None).size == (WIDTH, HEIGHT)


def test_title_slide_renders():
    detail, _ = _doc([[("x", 11)]])
    plan = plan_slides(detail.content, doc_title="A very long document title " * 5)
    assert render_title_slide(plan, (1, 1), 1, 2).size == (WIDTH, HEIGHT)


# --- end to end ----------------------------------------------------------------------


def test_generate_video_end_to_end(tmp_path):
    from moviepy import VideoFileClip

    detail, data = _doc(
        [
            [("Introduction", 20), ("The first page has two sentences. Here is the second.", 11)],
            [("Final words on page two.", 11)],
        ]
    )
    pdf = tmp_path / "d.pdf"
    pdf.write_bytes(data)
    stages = []
    result = generate_video(
        detail,
        pdf,
        tmp_path / "work",
        tmp_path / "v.mp4",
        tmp_path / "c.vtt",
        VideoOptions(start_page=1, end_page=2),
        SilentEngine(),
        progress=lambda stage, value: stages.append((stage, value)),
    )
    assert result.sentence_count == 4
    assert result.slide_count >= 2
    assert not (tmp_path / "work").exists()
    values = [v for _, v in stages]
    assert values == sorted(values) and values[-1] >= 0.99

    vtt = (tmp_path / "c.vtt").read_text(encoding="utf-8")
    expected = ["Introduction", "The first page has two sentences.", "Here is the second.", "Final words on page two."]
    for text in expected:
        assert text in vtt

    with VideoFileClip(str(tmp_path / "v.mp4")) as clip:
        assert clip.size == [WIDTH, HEIGHT]
        assert abs(clip.duration - result.duration) < 0.5
        assert clip.audio is not None


def test_generate_video_rejects_empty_ranges(tmp_path):
    detail, data = _doc([[("Text.", 11)], []])
    with pytest.raises(PipelineError, match="no text"):
        generate_video(
            detail,
            None,
            tmp_path / "w",
            tmp_path / "v.mp4",
            tmp_path / "c.vtt",
            VideoOptions(start_page=2, end_page=2),
            SilentEngine(),
        )
    with pytest.raises(PipelineError, match="within"):
        generate_video(
            detail,
            None,
            tmp_path / "w",
            tmp_path / "v.mp4",
            tmp_path / "c.vtt",
            VideoOptions(start_page=1, end_page=9),
            SilentEngine(),
        )


# --- real system voice (skipped where no speech engine is installed) ---------------


def _system_tts_available() -> bool:
    return bool(Pyttsx3Engine().list_voices())


@pytest.mark.skipif(sys.platform != "win32" and not _system_tts_available(), reason="no system speech engine")
def test_system_voice_produces_speech(tmp_path):
    engine = Pyttsx3Engine()
    voices = engine.list_voices()
    if not voices:
        pytest.skip("no system voices installed")
    paths = engine.synthesize(["Hello from the system voice.", "Second line."], tmp_path, voice=voices[0].id, rate=1.0)
    assert len(paths) == 2
    for p in paths:
        data = read_wav(p)
        assert len(data) > SAMPLE_RATE * 0.3
        assert np.abs(data).max() > 0.05  # not silence


def test_encoding_writes_temporary_files_only_in_the_job_folder(tmp_path, monkeypatch):
    """MoviePy defaults its temp audio file to the working directory, which is read-only
    in the Docker image. Run from an unrelated directory and check nothing lands there."""
    cwd = tmp_path / "cwd"
    cwd.mkdir()
    monkeypatch.chdir(cwd)
    detail, data = _doc([[("A short sentence to encode.", 11)]])
    out = tmp_path / "job"
    out.mkdir()
    generate_video(
        detail, None, out / "work", out / "v.mp4", out / "c.vtt", VideoOptions(start_page=1, end_page=1), SilentEngine()
    )
    assert (out / "v.mp4").is_file()
    assert list(cwd.iterdir()) == []
