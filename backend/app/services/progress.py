"""Reading progress: one saved position per (document, reader, mode)."""

from datetime import datetime, timezone

from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError

from app.db import SessionFactory
from app.db.models import DEFAULT_READER, ReadingProgress
from app.schemas import DocumentProgress, ModeProgress, ProgressUpdate
from app.services.storage import utc

_FIELDS = ("page", "block", "char_offset", "video_job_id", "video_time", "percent")


def _to_schema(row: ReadingProgress) -> ModeProgress:
    return ModeProgress(mode=row.mode, updated_at=utc(row.updated_at), **{f: getattr(row, f) for f in _FIELDS})


class ProgressService:
    def __init__(self, sessions: SessionFactory, reader: str = DEFAULT_READER):
        self.sessions = sessions
        self.reader = reader

    def get(self, doc_id: str) -> DocumentProgress:
        with self.sessions() as s:
            rows = list(
                s.scalars(
                    select(ReadingProgress)
                    .where(ReadingProgress.document_id == doc_id, ReadingProgress.reader_id == self.reader)
                    .order_by(ReadingProgress.updated_at)
                )
            )
        return DocumentProgress(
            document_id=doc_id,
            last_mode=rows[-1].mode if rows else None,
            modes={r.mode: _to_schema(r) for r in rows},
        )

    def save(self, doc_id: str, mode: str, update: ProgressUpdate) -> ModeProgress:
        """Insert or update the position for this mode (an "upsert")."""
        values = update.model_dump(include=set(_FIELDS))
        now = datetime.now(timezone.utc)
        for attempt in range(2):
            try:
                with self.sessions() as s, s.begin():
                    row = s.scalars(
                        select(ReadingProgress).where(
                            ReadingProgress.document_id == doc_id,
                            ReadingProgress.reader_id == self.reader,
                            ReadingProgress.mode == mode,
                        )
                    ).one_or_none()
                    if row is None:
                        row = ReadingProgress(document_id=doc_id, reader_id=self.reader, mode=mode)
                        s.add(row)
                    for key, value in values.items():
                        setattr(row, key, value)
                    row.updated_at = now
                return _to_schema(row)
            except IntegrityError:
                # Two saves raced to insert the same row; the retry finds and updates it.
                if attempt:
                    raise
        raise AssertionError("unreachable")

    def reset(self, doc_id: str) -> None:
        with self.sessions() as s, s.begin():
            s.execute(
                delete(ReadingProgress).where(
                    ReadingProgress.document_id == doc_id, ReadingProgress.reader_id == self.reader
                )
            )
