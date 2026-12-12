"""Document upload and retrieval endpoints."""

from pathlib import PurePath
from typing import Annotated

from fastapi import APIRouter, File, HTTPException, Response, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse

from app.api.deps import JobsDep, SettingsDep, StoreDep
from app.schemas import DocumentDetail, DocumentSummary, ErrorResponse
from app.services.extraction import EXTRACTORS, ExtractionError, looks_like_pdf
from app.services.storage import DocumentNotFound

router = APIRouter(prefix="/api/documents", tags=["documents"])

_CHUNK = 1024 * 1024
_MEDIA_TYPES = {"pdf": "application/pdf"}


def _file_type(filename: str) -> str:
    suffix = PurePath(filename).suffix.lower().lstrip(".")
    if suffix not in EXTRACTORS:
        allowed = ", ".join(f".{k}" for k in EXTRACTORS)
        raise HTTPException(
            status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            f"Unsupported file type '.{suffix or '?'}'. Supported: {allowed}.",
        )
    return suffix


async def _read_limited(upload: UploadFile, limit: int) -> bytes:
    """Read the upload in chunks, rejecting it as soon as it exceeds the size limit."""
    buf = bytearray()
    while chunk := await upload.read(_CHUNK):
        buf.extend(chunk)
        if len(buf) > limit:
            raise HTTPException(
                status.HTTP_413_CONTENT_TOO_LARGE,
                f"File is larger than the {limit // (1024 * 1024)} MB limit.",
            )
    return bytes(buf)


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    response_model=DocumentDetail,
    responses={
        400: {"model": ErrorResponse},
        413: {"model": ErrorResponse},
        415: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
    },
)
async def upload_document(
    file: Annotated[UploadFile, File(description="A PDF document")],
    store: StoreDep,
    settings: SettingsDep,
) -> DocumentDetail:
    filename = PurePath(file.filename or "").name  # strip any client-supplied path
    if not filename:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The upload has no filename.")
    file_type = _file_type(filename)

    data = await _read_limited(file, settings.max_upload_bytes)
    if not data:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The uploaded file is empty.")
    if file_type == "pdf" and not looks_like_pdf(data):
        raise HTTPException(status.HTTP_415_UNSUPPORTED_MEDIA_TYPE, "The file does not look like a valid PDF.")

    try:
        # PyMuPDF is CPU-bound and synchronous; keep it off the event loop.
        content = await run_in_threadpool(EXTRACTORS[file_type], data, settings.max_pages)
    except ExtractionError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from exc

    summary = store.save(filename=filename, file_type=file_type, data=data, content=content)
    return DocumentDetail(**summary.model_dump(), content=content)


@router.get("", response_model=list[DocumentSummary])
def list_documents(store: StoreDep) -> list[DocumentSummary]:
    return store.list()


@router.get("/{doc_id}", response_model=DocumentDetail, responses={404: {"model": ErrorResponse}})
def get_document(doc_id: str, store: StoreDep) -> DocumentDetail:
    try:
        return store.get(doc_id)
    except DocumentNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Document not found.") from None


@router.get("/{doc_id}/file", responses={404: {"model": ErrorResponse}})
def get_original_file(doc_id: str, store: StoreDep) -> FileResponse:
    try:
        summary = store.get_summary(doc_id)
        path = store.original_path(doc_id)
    except DocumentNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Document not found.") from None
    return FileResponse(
        path,
        media_type=_MEDIA_TYPES.get(summary.file_type, "application/octet-stream"),
        filename=summary.filename,
        content_disposition_type="inline",
    )


@router.delete(
    "/{doc_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={404: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def delete_document(doc_id: str, store: StoreDep, jobs: JobsDep) -> Response:
    try:
        if jobs.has_active(doc_id):
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "A video is being generated for this document. Cancel it in Watch mode first.",
            )
        store.delete(doc_id)
    except DocumentNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Document not found.") from None
    return Response(status_code=status.HTTP_204_NO_CONTENT)
