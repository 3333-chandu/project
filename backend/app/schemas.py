"""Pydantic models shared by the API and services."""

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field


class TextBlock(BaseModel):
    """A paragraph-like block of text exactly as it appears in the source document."""

    index: int = Field(description="Position of the block within its page (reading order).")
    text: str = Field(description="Original text. Line breaks inside the block are kept as '\\n'.")
    bbox: tuple[float, float, float, float] = Field(description="x0, y0, x1, y1 in PDF points.")
    role: Literal["heading", "paragraph", "code", "note"] = Field(
        default="paragraph",
        description="What kind of block this looks like. A hint for display and narration only.",
    )
    font_size: float | None = Field(default=None, description="Dominant font size in points.")


class OutlineEntry(BaseModel):
    """One entry of the PDF's own table of contents (bookmarks)."""

    level: int = Field(ge=1)
    title: str
    page: int = Field(ge=1, description="1-based target page.")


class Page(BaseModel):
    number: int = Field(description="1-based page number.")
    width: float
    height: float
    blocks: list[TextBlock]


class DocumentContent(BaseModel):
    """Everything extracted from one document."""

    title: str | None = None
    author: str | None = None
    page_count: int
    word_count: int
    pages: list[Page]
    outline: list[OutlineEntry] = []
    warnings: list[str] = []
    # Which version of the extractor produced this; older content is refreshed on open.
    extractor_version: int = 1


class DocumentSummary(BaseModel):
    """Lightweight metadata for listings (no page content)."""

    id: str
    filename: str
    file_type: str
    size_bytes: int
    page_count: int
    word_count: int
    title: str | None = None
    created_at: datetime
    warnings: list[str] = []
    # Reading progress (most recent across modes); null if never opened.
    progress_percent: float | None = None
    last_mode: str | None = None
    last_read_at: datetime | None = None


class DocumentDetail(DocumentSummary):
    content: DocumentContent


class VideoRequest(BaseModel):
    """Options for generating a Watch Mode video."""

    start_page: int | None = Field(default=None, ge=1, description="Defaults to 1.")
    end_page: int | None = Field(default=None, ge=1, description="Defaults to the last page (within the limit).")
    voice: str | None = Field(default=None, max_length=500, description="Voice id from /api/tts/voices.")
    rate: float = Field(default=1.0, ge=0.5, le=2.0)
    include_figures: bool = True
    read_code: bool = Field(default=False, description="Read code aloud; otherwise it is announced and shown.")


VideoStatus = Literal["queued", "running", "completed", "failed"]


class VideoJob(BaseModel):
    id: str
    document_id: str
    status: VideoStatus
    stage: str = ""
    progress: float = Field(default=0.0, ge=0, le=1)
    start_page: int
    end_page: int
    voice: str | None = None
    rate: float = 1.0
    include_figures: bool = True
    read_code: bool = False
    created_at: datetime
    updated_at: datetime
    error: str | None = None
    # Filled in when completed.
    duration_seconds: float | None = None
    slide_count: int | None = None
    sentence_count: int | None = None
    figure_count: int | None = None
    warnings: list[str] = []


class TTSVoice(BaseModel):
    id: str
    name: str
    languages: list[str] = []


ProgressMode = Literal["read", "listen", "watch"]


class ProgressUpdate(BaseModel):
    """A reading position. Read/Listen use page/block/char_offset; Watch uses the video."""

    page: int | None = Field(default=None, ge=1)
    block: int | None = Field(default=None, ge=0, description="Block index within the page.")
    char_offset: int | None = Field(default=None, ge=0, description="Offset in the block's displayed text.")
    video_job_id: str | None = Field(default=None, pattern=r"^[0-9a-f]{32}$")
    video_time: float | None = Field(default=None, ge=0, description="Seconds into the video.")
    percent: float = Field(default=0.0, ge=0, le=100, description="How far through the document (0–100).")


class ModeProgress(ProgressUpdate):
    mode: ProgressMode
    updated_at: datetime


class DocumentProgress(BaseModel):
    document_id: str
    last_mode: ProgressMode | None = None
    modes: dict[str, ModeProgress] = {}


class SpeechRequest(BaseModel):
    """One short passage for the natural voice to speak (Listen mode)."""

    text: str = Field(min_length=1, max_length=1000)
    voice: str = Field(max_length=100)


class ErrorResponse(BaseModel):
    detail: str
