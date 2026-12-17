"""Shared FastAPI dependencies."""

import threading
from typing import Annotated

from fastapi import Depends, Request

from app.config import Settings, get_settings
from app.db import SessionFactory, get_session_factory
from app.services.progress import ProgressService
from app.services.storage import DocumentStore
from app.video.jobs import VideoJobManager
from app.video.tts import get_engine
from app.voice.engine import NaturalVoices

_lock = threading.Lock()
_legacy_imported: set[str] = set()


def get_sessions(settings: Annotated[Settings, Depends(get_settings)]) -> SessionFactory:
    return get_session_factory(settings.resolved_database_url)


def get_store(
    settings: Annotated[Settings, Depends(get_settings)],
    sessions: Annotated[SessionFactory, Depends(get_sessions)],
) -> DocumentStore:
    store = DocumentStore(settings.data_dir, sessions)
    # Once per database + data folder: adopt documents uploaded before the database existed.
    key = f"{settings.resolved_database_url}|{settings.data_dir}"
    if key not in _legacy_imported:
        with _lock:
            if key not in _legacy_imported:
                store.import_legacy_metadata()
                _legacy_imported.add(key)
    return store


def get_progress(sessions: Annotated[SessionFactory, Depends(get_sessions)]) -> ProgressService:
    return ProgressService(sessions)


def get_natural_voices(request: Request, settings: Annotated[Settings, Depends(get_settings)]) -> NaturalVoices:
    """One set of natural voices per app; the models load on first use and are then shared."""
    state = request.app.state
    with _lock:
        if getattr(state, "natural_voices", None) is None:
            state.natural_voices = NaturalVoices(settings.resolved_models_dir)
        return state.natural_voices


def get_job_manager(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
    store: Annotated[DocumentStore, Depends(get_store)],
    natural: Annotated[NaturalVoices, Depends(get_natural_voices)],
) -> VideoJobManager:
    """One job manager (and worker thread) per app, created on first use."""
    state = request.app.state
    with _lock:
        if getattr(state, "video_jobs", None) is None:
            state.video_jobs = VideoJobManager(store, get_engine(settings, natural))
        return state.video_jobs


SettingsDep = Annotated[Settings, Depends(get_settings)]
StoreDep = Annotated[DocumentStore, Depends(get_store)]
JobsDep = Annotated[VideoJobManager, Depends(get_job_manager)]
NaturalVoicesDep = Annotated[NaturalVoices, Depends(get_natural_voices)]
ProgressDep = Annotated[ProgressService, Depends(get_progress)]
