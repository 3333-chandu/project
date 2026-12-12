"""ORM models. Types are portable between SQLite and PostgreSQL."""

from datetime import datetime

from sqlalchemy import JSON, DateTime, Float, ForeignKey, Integer, String, UniqueConstraint
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

# Until accounts exist, everyone using this server is the same reader. The column is
# there so per-user progress needs no schema change later.
DEFAULT_READER = "local"


class Base(DeclarativeBase):
    pass


class Document(Base):
    """Metadata for an uploaded document. Its files (original + extracted content)
    live on disk under data/documents/<id>/."""

    __tablename__ = "documents"

    id: Mapped[str] = mapped_column(String(32), primary_key=True)
    filename: Mapped[str] = mapped_column(String(255))
    file_type: Mapped[str] = mapped_column(String(16))
    size_bytes: Mapped[int] = mapped_column(Integer)
    page_count: Mapped[int] = mapped_column(Integer)
    word_count: Mapped[int] = mapped_column(Integer)
    title: Mapped[str | None] = mapped_column(String(500))
    warnings: Mapped[list[str]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)

    progress: Mapped[list["ReadingProgress"]] = relationship(
        back_populates="document", cascade="all, delete-orphan", passive_deletes=True
    )


class ReadingProgress(Base):
    """Where a reader is in a document, per mode (read / listen / watch).

    Positions are stored in document terms (page, block, character offset; or video id
    and time), not UI terms, so they stay valid if the UI's layout or segmentation changes.
    """

    __tablename__ = "reading_progress"
    __table_args__ = (UniqueConstraint("document_id", "reader_id", "mode", name="uq_progress_doc_reader_mode"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    document_id: Mapped[str] = mapped_column(String(32), ForeignKey("documents.id", ondelete="CASCADE"), index=True)
    reader_id: Mapped[str] = mapped_column(String(64), default=DEFAULT_READER)
    mode: Mapped[str] = mapped_column(String(16))
    page: Mapped[int | None] = mapped_column(Integer)
    block: Mapped[int | None] = mapped_column(Integer)
    char_offset: Mapped[int | None] = mapped_column(Integer)
    video_job_id: Mapped[str | None] = mapped_column(String(32))
    video_time: Mapped[float | None] = mapped_column(Float)
    percent: Mapped[float] = mapped_column(Float, default=0.0)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)

    document: Mapped[Document] = relationship(back_populates="progress")
