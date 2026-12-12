"""Reading progress endpoints."""

from fastapi import APIRouter, HTTPException, Response, status

from app.api.deps import ProgressDep, StoreDep
from app.schemas import DocumentProgress, ErrorResponse, ModeProgress, ProgressMode, ProgressUpdate
from app.services.storage import DocumentNotFound

router = APIRouter(prefix="/api/documents/{doc_id}/progress", tags=["progress"])
NOT_FOUND = {404: {"model": ErrorResponse}}


def _page_count(store, doc_id: str) -> int:
    try:
        return store.get_summary(doc_id).page_count
    except DocumentNotFound:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Document not found.") from None


@router.get("", response_model=DocumentProgress, responses=NOT_FOUND)
def get_progress(doc_id: str, store: StoreDep, progress: ProgressDep) -> DocumentProgress:
    _page_count(store, doc_id)
    return progress.get(doc_id)


@router.put("/{mode}", response_model=ModeProgress, responses={**NOT_FOUND, 422: {"model": ErrorResponse}})
def save_progress(
    doc_id: str, mode: ProgressMode, body: ProgressUpdate, store: StoreDep, progress: ProgressDep
) -> ModeProgress:
    pages = _page_count(store, doc_id)
    if mode in ("read", "listen"):
        if body.page is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "A page is required for this mode.")
    elif body.video_job_id is None or body.video_time is None:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "A video and time are required for Watch mode.")
    if body.page is not None and body.page > pages:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"This document has {pages} pages.")
    return progress.save(doc_id, mode, body)


@router.delete("", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND)
def reset_progress(doc_id: str, store: StoreDep, progress: ProgressDep) -> Response:
    _page_count(store, doc_id)
    progress.reset(doc_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
