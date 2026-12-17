"""Background video jobs.

Videos take from seconds to minutes, so generation runs on a single background worker
thread (one video at a time keeps CPU use predictable) and clients poll for progress.

Each job lives next to its document:
    <data>/documents/<doc_id>/videos/<job_id>/job.json, video.mp4, captions.vtt
Job state is persisted on every update, so it survives page reloads; jobs that were
running when the server stopped are marked failed on the next start.
"""

import logging
import re
import shutil
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

from app.schemas import TTSVoice, VideoJob
from app.services.storage import DocumentNotFound, DocumentStore
from app.video.pipeline import Cancelled, PipelineError, VideoOptions, generate_video
from app.video.tts import TTSEngine, TTSError

log = logging.getLogger(__name__)

_ID_RE = re.compile(r"^[0-9a-f]{32}$")
ACTIVE = ("queued", "running")
_SAVE_INTERVAL_S = 0.5
# Other programs (OneDrive/Dropbox sync, antivirus, search indexing) may briefly open a
# file; on Windows, replacing it then fails with "Access is denied". Retry with backoff.
_WRITE_RETRIES = 8
_WRITE_BACKOFF_S = 0.025


def _atomic_write(path: Path, text: str, retries: int = _WRITE_RETRIES) -> None:
    """Write via a temp file + rename, so readers never see a half-written file."""
    tmp = path.with_name(path.name + ".tmp")
    for attempt in range(retries + 1):
        try:
            tmp.write_text(text, encoding="utf-8")
            tmp.replace(path)
            return
        except PermissionError:
            if attempt == retries:
                raise
            time.sleep(_WRITE_BACKOFF_S * 2**attempt)  # 25 ms … ~3 s in total


class JobNotFound(Exception):
    pass


def _now() -> datetime:
    return datetime.now(timezone.utc)


class VideoJobManager:
    def __init__(self, store: DocumentStore, engine: TTSEngine):
        self.store = store
        self.engine = engine
        self._executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="video")
        # Guards job.json reads/writes: on Windows, replacing a file another thread is
        # reading fails, so all file access to job state goes through this lock.
        self._lock = threading.RLock()
        self._cancelled: set[str] = set()
        # Live state of queued/running jobs, so polling never has to race the worker.
        self._active: dict[str, VideoJob] = {}
        self._voices: list[TTSVoice] | None = None
        self._recover()

    # ------------------------------------------------------------ storage ----
    def _videos_dir(self, doc_id: str) -> Path:
        return self.store.document_dir(doc_id) / "videos"

    def job_dir(self, doc_id: str, job_id: str) -> Path:
        if not _ID_RE.match(job_id):
            raise JobNotFound(job_id)
        return self._videos_dir(doc_id) / job_id

    def _save(self, job: VideoJob, *, best_effort: bool = False) -> None:
        """Persist job state. The in-memory copy is always updated first, so API reads stay
        correct even if the file write is delayed. With best_effort, a file that stays locked
        is skipped (a later progress update will write it) instead of failing the job."""
        with self._lock:
            if job.status in ACTIVE:
                self._active[job.id] = job.model_copy()
            else:
                self._active.pop(job.id, None)
            folder = self.job_dir(job.document_id, job.id)
            if not folder.is_dir():
                return  # deleted meanwhile
            try:
                _atomic_write(folder / "job.json", job.model_dump_json(), retries=2 if best_effort else _WRITE_RETRIES)
            except PermissionError:
                if not best_effort:
                    raise
                log.warning("Skipped a progress update for job %s: job.json is locked by another program", job.id)

    def _load(self, path: Path) -> VideoJob | None:
        with self._lock:
            live = self._active.get(path.parent.name)
            if live is not None:
                return live.model_copy()
            try:
                return VideoJob.model_validate_json(path.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                return None

    def _recover(self) -> None:
        for path in self.store.root.glob("*/videos/*/job.json"):
            job = self._load(path)
            if job and job.status in ACTIVE:
                job.status, job.error, job.updated_at = "failed", "Interrupted because the server restarted.", _now()
                self._save(job)

    # ------------------------------------------------------------ public API ----
    def voices(self) -> list[TTSVoice]:
        if self._voices is None:
            self._voices = [TTSVoice(id=v.id, name=v.name, languages=v.languages) for v in self.engine.list_voices()]
        return self._voices

    def list(self, doc_id: str) -> list[VideoJob]:
        self.store.get_summary(doc_id)  # 404 for unknown documents
        jobs = [j for p in self._videos_dir(doc_id).glob("*/job.json") if (j := self._load(p))]
        return sorted(jobs, key=lambda j: j.created_at, reverse=True)

    def get(self, doc_id: str, job_id: str) -> VideoJob:
        job = self._load(self.job_dir(doc_id, job_id) / "job.json")
        if job is None:
            raise JobNotFound(job_id)
        return job

    def has_active(self, doc_id: str) -> bool:
        return any(j.status in ACTIVE for j in self.list(doc_id))

    def create(self, doc_id: str, options: VideoOptions) -> VideoJob:
        with self._lock:
            now = _now()
            job = VideoJob(
                id=uuid.uuid4().hex,
                document_id=doc_id,
                status="queued",
                stage="Waiting to start",
                start_page=options.start_page,
                end_page=options.end_page,
                voice=options.voice,
                rate=options.rate,
                include_figures=options.include_figures,
                read_code=options.read_code,
                created_at=now,
                updated_at=now,
            )
            self.job_dir(doc_id, job.id).mkdir(parents=True)
            self._save(job)
            snapshot = job.model_copy()
        # The worker mutates `job`; callers get an independent snapshot.
        self._executor.submit(self._run, job, options)
        return snapshot

    def delete(self, doc_id: str, job_id: str) -> None:
        with self._lock:
            job = self.get(doc_id, job_id)
            if job.status == "queued":
                self._discard(job, self.job_dir(doc_id, job_id))  # never started: just drop it
                return
            if job.status == "running":
                # The worker stops at its next checkpoint and removes the folder.
                self._cancelled.add(job_id)
                return
            shutil.rmtree(self.job_dir(doc_id, job_id), ignore_errors=True)

    def video_path(self, doc_id: str, job_id: str) -> Path:
        return self.job_dir(doc_id, job_id) / "video.mp4"

    def captions_path(self, doc_id: str, job_id: str) -> Path:
        return self.job_dir(doc_id, job_id) / "captions.vtt"

    def shutdown(self) -> None:
        self._cancelled.update(self._active_ids())
        self._executor.shutdown(wait=False, cancel_futures=True)

    def _active_ids(self) -> set[str]:
        return {
            j.id for p in self.store.root.glob("*/videos/*/job.json") if (j := self._load(p)) and j.status in ACTIVE
        }

    # ------------------------------------------------------------ worker ----
    def _run(self, job: VideoJob, options: VideoOptions) -> None:
        folder = self.job_dir(job.document_id, job.id)
        if job.id in self._cancelled or not folder.is_dir():
            self._discard(job, folder)
            return
        last_save = 0.0

        def progress(stage: str, value: float) -> None:
            nonlocal last_save
            job.stage, job.progress = stage, round(min(max(value, 0.0), 1.0), 3)
            if time.monotonic() - last_save >= _SAVE_INTERVAL_S:
                job.updated_at = _now()
                self._save(job, best_effort=True)  # a progress tick must never fail the video
                last_save = time.monotonic()

        job.status, job.stage = "running", "Starting"
        self._save(job)
        try:
            doc = self.store.get(job.document_id)
            result = generate_video(
                doc,
                self.store.original_path(job.document_id),
                folder / "work",
                folder / "video.mp4",
                folder / "captions.vtt",
                options,
                self.engine,
                progress=progress,
                is_cancelled=lambda: job.id in self._cancelled or not folder.is_dir(),
            )
        except Cancelled:
            self._discard(job, folder)
            return
        except (PipelineError, TTSError) as exc:
            self._fail(job, str(exc))
            return
        except DocumentNotFound:
            with self._lock:
                self._active.pop(job.id, None)
            return  # document deleted while generating
        except Exception:
            log.exception("Video generation failed for job %s", job.id)
            self._fail(job, "Video generation failed unexpectedly. Please try again.")
            return
        finally:
            shutil.rmtree(folder / "work", ignore_errors=True)

        job.status, job.stage, job.progress, job.updated_at = "completed", "Done", 1.0, _now()
        job.duration_seconds = result.duration
        job.slide_count = result.slide_count
        job.sentence_count = result.sentence_count
        job.figure_count = result.figure_count
        job.warnings = result.warnings
        self._save(job)

    def _discard(self, job: VideoJob, folder: Path) -> None:
        with self._lock:
            self._cancelled.discard(job.id)
            self._active.pop(job.id, None)
            shutil.rmtree(folder, ignore_errors=True)

    def _fail(self, job: VideoJob, message: str) -> None:
        job.status, job.error, job.updated_at = "failed", message, _now()
        self._save(job)
