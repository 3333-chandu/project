"""Document storage: metadata in the database, files on disk.

Files:     <data_dir>/documents/<id>/original.<ext>   (the upload, byte for byte)
                                    /content.json     (extracted DocumentContent)
                                    /videos/...        (Watch Mode output)
Database:  documents table (metadata), reading_progress table (see progress.py).

Large, write-once content stays in files (cheap, easy to back up or move to object
storage); the database holds what is queried and updated.
"""

import json
import re
import shutil
import uuid
from datetime import datetime, timezone
from pathlib import Path

from sqlalchemy import select

from app.db import SessionFactory
from app.db.models import DEFAULT_READER, Document, ReadingProgress
from app.schemas import DocumentContent, DocumentDetail, DocumentSummary
from app.services.extraction import EXTRACTOR_VERSION, EXTRACTORS, ExtractionError

_ID_RE = re.compile(r"^[0-9a-f]{32}$")


class DocumentNotFound(Exception):
    pass


def utc(dt: datetime | None) -> datetime | None:
    """SQLite returns naive datetimes; everything we store is UTC."""
    if dt is not None and dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt


class DocumentStore:
    def __init__(self, data_dir: Path, sessions: SessionFactory):
        self.root = Path(data_dir) / "documents"
        self.root.mkdir(parents=True, exist_ok=True)
        self.sessions = sessions

    def _dir(self, doc_id: str) -> Path:
        # Validate the id format so a crafted id can never escape the data directory.
        if not _ID_RE.match(doc_id):
            raise DocumentNotFound(doc_id)
        return self.root / doc_id

    def document_dir(self, doc_id: str) -> Path:
        """Folder holding everything stored for a document (validated id)."""
        return self._dir(doc_id)

    @staticmethod
    def _summary(doc: Document, progress: ReadingProgress | None = None) -> DocumentSummary:
        return DocumentSummary(
            id=doc.id,
            filename=doc.filename,
            file_type=doc.file_type,
            size_bytes=doc.size_bytes,
            page_count=doc.page_count,
            word_count=doc.word_count,
            title=doc.title,
            created_at=utc(doc.created_at),
            warnings=list(doc.warnings or []),
            progress_percent=progress.percent if progress else None,
            last_mode=progress.mode if progress else None,
            last_read_at=utc(progress.updated_at) if progress else None,
        )

    def save(self, *, filename: str, file_type: str, data: bytes, content: DocumentContent) -> DocumentSummary:
        doc_id = uuid.uuid4().hex
        folder = self._dir(doc_id)
        folder.mkdir(parents=True)
        try:
            (folder / f"original.{file_type}").write_bytes(data)
            (folder / "content.json").write_text(content.model_dump_json(), encoding="utf-8")
            doc = Document(
                id=doc_id,
                filename=filename,
                file_type=file_type,
                size_bytes=len(data),
                page_count=content.page_count,
                word_count=content.word_count,
                title=content.title,
                warnings=content.warnings,
                created_at=datetime.now(timezone.utc),
            )
            with self.sessions() as s, s.begin():
                s.add(doc)
        except Exception:
            shutil.rmtree(folder, ignore_errors=True)
            raise
        return self._summary(doc)

    def _get_row(self, doc_id: str) -> Document:
        self._dir(doc_id)  # validates the id
        with self.sessions() as s:
            doc = s.get(Document, doc_id)
        if doc is None:
            raise DocumentNotFound(doc_id)
        return doc

    def get_summary(self, doc_id: str) -> DocumentSummary:
        return self._summary(self._get_row(doc_id), self._latest_progress().get(doc_id))

    def get(self, doc_id: str) -> DocumentDetail:
        summary = self.get_summary(doc_id)
        path = self._dir(doc_id) / "content.json"
        if not path.is_file():
            raise DocumentNotFound(doc_id)
        content = DocumentContent.model_validate_json(path.read_text(encoding="utf-8"))
        if content.extractor_version < EXTRACTOR_VERSION:
            content = self._refresh_content(doc_id, summary.file_type, path) or content
        return DocumentDetail(**summary.model_dump(), content=content)

    def _refresh_content(self, doc_id: str, file_type: str, path: Path) -> DocumentContent | None:
        """Extract again from the untouched original, so older uploads get new features."""
        try:
            content = EXTRACTORS[file_type]((self._dir(doc_id) / f"original.{file_type}").read_bytes(), None)
            path.write_text(content.model_dump_json(), encoding="utf-8")
            return content
        except (KeyError, OSError, ExtractionError):
            return None  # keep using the stored version

    def original_path(self, doc_id: str) -> Path:
        doc = self._get_row(doc_id)
        return self._dir(doc_id) / f"original.{doc.file_type}"

    def _latest_progress(self, reader: str = DEFAULT_READER) -> dict[str, ReadingProgress]:
        """Most recently updated progress row per document."""
        latest: dict[str, ReadingProgress] = {}
        with self.sessions() as s:
            rows = s.scalars(
                select(ReadingProgress).where(ReadingProgress.reader_id == reader).order_by(ReadingProgress.updated_at)
            )
            for row in rows:
                latest[row.document_id] = row  # later rows overwrite earlier ones
        return latest

    def list(self) -> list[DocumentSummary]:
        """Documents, most recently read (or uploaded) first."""
        progress = self._latest_progress()
        with self.sessions() as s:
            docs = list(s.scalars(select(Document)))
        items = [self._summary(d, progress.get(d.id)) for d in docs]
        return sorted(items, key=lambda d: d.last_read_at or d.created_at, reverse=True)

    def delete(self, doc_id: str) -> None:
        folder = self._dir(doc_id)
        with self.sessions() as s, s.begin():
            doc = s.get(Document, doc_id)
            if doc is None:
                raise DocumentNotFound(doc_id)
            # Remove files first: if that fails (e.g. a file is open on Windows) the
            # transaction rolls back and the document stays fully intact.
            if folder.is_dir():
                shutil.rmtree(folder)
            s.delete(doc)

    def import_legacy_metadata(self) -> int:
        """Import documents uploaded before the database existed (they have meta.json).

        Safe to run repeatedly: documents already in the database are skipped.
        """
        imported = 0
        with self.sessions() as s, s.begin():
            known = set(s.scalars(select(Document.id)))
            for meta in self.root.glob("*/meta.json"):
                doc_id = meta.parent.name
                if doc_id in known or not _ID_RE.match(doc_id) or not (meta.parent / "content.json").is_file():
                    continue
                try:
                    old = DocumentSummary.model_validate(json.loads(meta.read_text(encoding="utf-8")))
                except (OSError, ValueError):
                    continue
                s.add(
                    Document(
                        id=doc_id,
                        filename=old.filename,
                        file_type=old.file_type,
                        size_bytes=old.size_bytes,
                        page_count=old.page_count,
                        word_count=old.word_count,
                        title=old.title,
                        warnings=old.warnings,
                        created_at=old.created_at,
                    )
                )
                imported += 1
        return imported
