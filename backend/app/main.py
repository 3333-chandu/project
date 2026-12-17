"""FastAPI application entry point.  Run with:  uvicorn app.main:app --reload"""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app import __version__
from app.api import documents, health, progress, speech, videos
from app.config import get_settings

log = logging.getLogger("readless")


def configure_logging(level: str) -> None:
    logging.basicConfig(
        level=level.upper(),
        format="%(asctime)s %(levelname)s %(name)s: %(message)s",
    )


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    log.info("ReadLess AI %s starting (data: %s, tts: %s)", __version__, settings.data_dir, settings.tts_engine)
    yield
    jobs = getattr(app.state, "video_jobs", None)
    if jobs is not None:
        jobs.shutdown()


def create_app() -> FastAPI:
    settings = get_settings()
    configure_logging(settings.log_level)
    app = FastAPI(
        title="ReadLess AI API",
        version=__version__,
        description="Upload documents and consume them by reading, listening, or watching.",
        lifespan=lifespan,
        # Interactive API docs can be switched off in production.
        docs_url="/api/docs" if settings.enable_docs else None,
        redoc_url=None,
        openapi_url="/api/openapi.json" if settings.enable_docs else None,
    )
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_methods=["GET", "POST", "PUT", "DELETE"],
        allow_headers=["Content-Type", "Range"],
    )
    app.include_router(health.router)
    app.include_router(documents.router)
    app.include_router(videos.router)
    app.include_router(progress.router)
    app.include_router(speech.router)
    return app


app = create_app()
