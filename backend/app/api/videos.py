"""Watch Mode endpoints: generate narrated slide videos and serve them."""

from pathlib import Path

from fastapi import APIRouter, HTTPException, Response, status
from fastapi.responses import FileResponse

from app.api.deps import JobsDep, SettingsDep, StoreDep
from app.schemas import ErrorResponse, TTSVoice, VideoJob, VideoRequest
from app.services.storage import DocumentNotFound
from app.video.jobs import JobNotFound
from app.video.pipeline import VideoOptions

router = APIRouter(tags=["videos"])

NOT_FOUND = {404: {"model": ErrorResponse}}


def _not_found(what: str = "Video") -> HTTPException:
    return HTTPException(status.HTTP_404_NOT_FOUND, f"{what} not found.")


@router.get("/api/tts/voices", response_model=list[TTSVoice])
def list_voices(jobs: JobsDep) -> list[TTSVoice]:
    """Voices available for video narration on this server."""
    return jobs.voices()


@router.post(
    "/api/documents/{doc_id}/videos",
    status_code=status.HTTP_202_ACCEPTED,
    response_model=VideoJob,
    responses={**NOT_FOUND, 409: {"model": ErrorResponse}, 422: {"model": ErrorResponse}},
)
def create_video(doc_id: str, body: VideoRequest, store: StoreDep, jobs: JobsDep, settings: SettingsDep) -> VideoJob:
    try:
        summary = store.get_summary(doc_id)
    except DocumentNotFound:
        raise _not_found("Document") from None

    pages = summary.page_count
    start = body.start_page or 1
    end = body.end_page or min(pages, start + settings.max_video_pages - 1)
    if start > pages or end > pages:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, f"This document has {pages} pages.")
    if end < start:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "The end page must not be before the start page.")
    if end - start + 1 > settings.max_video_pages:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            f"A video can cover at most {settings.max_video_pages} pages. Choose a smaller range.",
        )
    if body.voice and body.voice not in {v.id for v in jobs.voices()}:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Unknown voice. Pick one from the list.")
    if jobs.has_active(doc_id):
        raise HTTPException(status.HTTP_409_CONFLICT, "A video for this document is already being generated.")

    return jobs.create(
        doc_id,
        VideoOptions(
            start_page=start,
            end_page=end,
            voice=body.voice,
            rate=body.rate,
            include_figures=body.include_figures,
            read_code=body.read_code,
        ),
    )


@router.get("/api/documents/{doc_id}/videos", response_model=list[VideoJob], responses=NOT_FOUND)
def list_videos(doc_id: str, jobs: JobsDep) -> list[VideoJob]:
    try:
        return jobs.list(doc_id)
    except DocumentNotFound:
        raise _not_found("Document") from None


@router.get("/api/documents/{doc_id}/videos/{job_id}", response_model=VideoJob, responses=NOT_FOUND)
def get_video(doc_id: str, job_id: str, jobs: JobsDep) -> VideoJob:
    try:
        return jobs.get(doc_id, job_id)
    except (DocumentNotFound, JobNotFound):
        raise _not_found() from None


def _completed_file(jobs, doc_id: str, job_id: str, path_fn) -> Path:
    try:
        job = jobs.get(doc_id, job_id)
        path = path_fn(doc_id, job_id)
    except (DocumentNotFound, JobNotFound):
        raise _not_found() from None
    if job.status != "completed" or not path.is_file():
        raise HTTPException(status.HTTP_404_NOT_FOUND, "The video is not ready yet.")
    return path


@router.get("/api/documents/{doc_id}/videos/{job_id}/video.mp4", responses=NOT_FOUND)
def get_video_file(doc_id: str, job_id: str, jobs: JobsDep) -> FileResponse:
    # FileResponse supports HTTP range requests, so the browser can seek.
    path = _completed_file(jobs, doc_id, job_id, jobs.video_path)
    return FileResponse(path, media_type="video/mp4")


@router.get("/api/documents/{doc_id}/videos/{job_id}/captions.vtt", responses=NOT_FOUND)
def get_captions(doc_id: str, job_id: str, jobs: JobsDep) -> FileResponse:
    path = _completed_file(jobs, doc_id, job_id, jobs.captions_path)
    return FileResponse(path, media_type="text/vtt; charset=utf-8")


@router.delete("/api/documents/{doc_id}/videos/{job_id}", status_code=status.HTTP_204_NO_CONTENT, responses=NOT_FOUND)
def delete_video(doc_id: str, job_id: str, jobs: JobsDep) -> Response:
    """Delete a finished video, or cancel one that is still being generated."""
    try:
        jobs.delete(doc_id, job_id)
    except (DocumentNotFound, JobNotFound):
        raise _not_found() from None
    return Response(status_code=status.HTTP_204_NO_CONTENT)
