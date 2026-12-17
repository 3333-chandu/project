"""End-to-end video generation for one document.

Stages and their share of the progress bar:
    figures 0–5%, planning 5–8%, narration 8–50%, slide frames 50–62%, encoding 62–100%.

Timing model: the narration timeline is built first (exact length of every sentence's
audio), and slide frames + captions are aligned to it. So highlighting and captions are
always in sync with the voice, whatever voice or speed is used.
"""

import bisect
import os
import shutil
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image

from app.schemas import DocumentDetail
from app.video.audio import Timeline, read_wav, trim_silence
from app.video.captions import Caption, to_webvtt
from app.video.planner import SlidePlan, plan_slides
from app.video.render import render_slide, render_title_slide
from app.video.tts import TTSEngine
from app.video.visuals import extract_figures

FPS = 10
TITLE_SECONDS = 3.0
FIGURE_SECONDS = 4.0
SENTENCE_GAP_S = 0.25
SLIDE_END_PAUSE_S = 0.6
# Time to look at code that is shown but not read aloud.
CODE_SECONDS_PER_LINE = 0.8
CODE_SECONDS_RANGE = (4.0, 12.0)


class PipelineError(Exception):
    """A user-facing failure (bad options, nothing to narrate, ...)."""


class Cancelled(Exception):
    pass


@dataclass
class VideoOptions:
    start_page: int
    end_page: int
    voice: str | None = None
    rate: float = 1.0
    include_figures: bool = True
    read_code: bool = False


@dataclass
class VideoResult:
    duration: float
    slide_count: int
    sentence_count: int
    figure_count: int
    warnings: list[str] = field(default_factory=list)


Progress = Callable[[str, float], None]


@dataclass
class _Frame:
    slide_index: int
    active: int | None
    start: float
    end: float
    path: Path | None = None


def _build_timeline(plan: SlidePlan, wavs: dict[int, Path]) -> tuple[Timeline, list[_Frame], list[Caption]]:
    timeline = Timeline()
    frames: list[_Frame] = []
    captions: list[Caption] = []
    for i, slide in enumerate(plan.slides):
        sentences = slide.sentences
        if not sentences:
            cue = timeline.add_silence(TITLE_SECONDS if slide.kind == "title" else FIGURE_SECONDS)
            frames.append(_Frame(i, None, cue.start, cue.end))
            continue
        for j, s in enumerate(sentences):
            cue = timeline.add_speech(trim_silence(read_wav(wavs[s.id])), s.id)
            captions.append(Caption(cue.start, cue.end, s.caption))
            gap = SENTENCE_GAP_S + (SLIDE_END_PAUSE_S if j == len(sentences) - 1 else 0)
            if s is slide.code_intro:
                low, high = CODE_SECONDS_RANGE
                gap = min(high, max(low, CODE_SECONDS_PER_LINE * len(slide.code)))
            timeline.add_silence(gap)
            frames.append(_Frame(i, s.id, cue.start, timeline.duration))
    return timeline, frames, captions


def _encode(frames: list[_Frame], audio_path: Path, out_path: Path, on_progress: Callable[[float], None]) -> None:
    # Imported lazily: MoviePy is heavy and only needed here.
    from moviepy import AudioFileClip, VideoClip
    from proglog import ProgressBarLogger

    class _Logger(ProgressBarLogger):
        def bars_callback(self, bar, attr, value, old_value=None):
            if bar == "frame_index" and attr == "index":
                total = self.bars[bar].get("total") or 1
                on_progress(min(1.0, value / total))

    starts = [f.start for f in frames]
    cache: dict[str, object] = {"path": None, "array": None}

    def frame_at(t: float) -> np.ndarray:
        # Only the current slide image is kept in memory, however long the video.
        idx = max(0, bisect.bisect_right(starts, t) - 1)
        path = frames[idx].path
        if cache["path"] != path:
            with Image.open(path) as im:
                cache["array"] = np.asarray(im.convert("RGB"))
            cache["path"] = path
        return cache["array"]

    audio = AudioFileClip(str(audio_path))
    duration = min(frames[-1].end, audio.duration)
    clip = VideoClip(frame_function=frame_at, duration=duration).with_audio(audio.with_duration(duration))
    try:
        clip.write_videofile(
            str(out_path),
            fps=FPS,
            codec="libx264",
            audio_codec="aac",
            preset="veryfast",
            pixel_format="yuv420p",  # plays in every browser
            # MoviePy's temporary audio file defaults to the current directory, which may
            # be read-only (containers) and is shared between jobs. Keep it in the job folder.
            temp_audiofile_path=str(out_path.parent),
            ffmpeg_params=["-tune", "stillimage", "-movflags", "+faststart"],
            threads=max(1, (os.cpu_count() or 2) - 1),
            logger=_Logger(),
        )
    finally:
        clip.close()
        audio.close()


def generate_video(
    doc: DocumentDetail,
    pdf_path: Path | None,
    work_dir: Path,
    out_video: Path,
    out_captions: Path,
    options: VideoOptions,
    engine: TTSEngine,
    progress: Progress = lambda stage, value: None,
    is_cancelled: Callable[[], bool] = lambda: False,
) -> VideoResult:
    def step(stage: str, value: float) -> None:
        if is_cancelled():
            raise Cancelled()
        progress(stage, value)

    content = doc.content
    start, end = options.start_page, options.end_page
    if not (1 <= start <= end <= content.page_count):
        raise PipelineError(f"Pages must be within 1–{content.page_count}.")
    work_dir.mkdir(parents=True, exist_ok=True)
    warnings: list[str] = []

    # 1. Figures from the original PDF.
    figures: dict[int, list[Path]] = {}
    if options.include_figures and pdf_path and pdf_path.suffix.lower() == ".pdf":
        step("Finding figures", 0.01)
        try:
            figures = extract_figures(pdf_path, work_dir / "figures", range(start, end + 1))
        except Exception:  # figures are a bonus; never fail the video because of them
            warnings.append("Figures could not be extracted from this PDF.")

    # 2. Slides.
    step("Planning slides", 0.05)
    plan = plan_slides(
        content,
        doc_title=doc.title or doc.filename,
        start_page=start,
        end_page=end,
        figures=figures,
        read_code=options.read_code,
    )
    sentences = plan.sentences
    if not sentences:
        raise PipelineError("The selected pages have no text to narrate.")

    # 3. Narration.
    step("Generating narration", 0.08)
    wav_list = engine.synthesize(
        [s.spoken for s in sentences],
        work_dir / "tts",
        voice=options.voice,
        rate=options.rate,
        progress=lambda n: step("Generating narration", 0.08 + 0.42 * n / len(sentences)),
    )
    wavs = {s.id: p for s, p in zip(sentences, wav_list, strict=True)}

    timeline, frames, captions = _build_timeline(plan, wavs)
    audio_path = work_dir / "narration.wav"
    timeline.write(audio_path)

    # 4. Slide frames (one image per slide per highlighted sentence).
    frame_dir = work_dir / "frames"
    frame_dir.mkdir(exist_ok=True)
    total = len(plan.slides)
    for n, f in enumerate(frames):
        if n % 10 == 0:
            step("Drawing slides", 0.50 + 0.12 * n / len(frames))
        slide = plan.slides[f.slide_index]
        if slide.kind == "title":
            img = render_title_slide(plan, (start, end), f.slide_index + 1, total)
        else:
            img = render_slide(plan, slide, f.slide_index + 1, total, f.active)
        f.path = frame_dir / f"f{n:05d}.png"
        img.save(f.path, optimize=False, compress_level=1)

    # 5. Captions and video.
    out_captions.write_text(to_webvtt(captions), encoding="utf-8")
    step("Encoding video", 0.62)
    tmp_video = out_video.with_suffix(".partial.mp4")
    _encode(frames, audio_path, tmp_video, lambda v: step("Encoding video", 0.62 + 0.37 * v))
    tmp_video.replace(out_video)
    step("Finishing", 0.99)
    shutil.rmtree(work_dir, ignore_errors=True)

    return VideoResult(
        duration=round(timeline.duration, 2),
        slide_count=total,
        sentence_count=len(sentences),
        figure_count=sum(len(v) for v in figures.values()),
        warnings=warnings,
    )
