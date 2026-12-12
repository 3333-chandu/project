"""Health endpoints for load balancers and container orchestrators.

/api/health        liveness: the process is up (cheap, no dependencies)
/api/health/ready  readiness: database reachable, data folder writable, FFmpeg present
"""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app import __version__
from app.api.deps import SettingsDep, get_sessions
from app.db import SessionFactory

router = APIRouter(prefix="/api/health", tags=["meta"])


@router.get("")
def liveness() -> dict[str, str]:
    return {"status": "ok", "version": __version__}


def _check_database(sessions: SessionFactory) -> str:
    with sessions() as s:
        s.execute(text("SELECT 1"))
    return "ok"


def _check_storage(settings) -> str:
    probe = settings.data_dir / f".write-test-{uuid.uuid4().hex}"
    probe.write_text("ok", encoding="utf-8")
    probe.unlink()
    return "ok"


def _check_ffmpeg() -> str:
    import imageio_ffmpeg

    imageio_ffmpeg.get_ffmpeg_exe()  # raises if no FFmpeg binary is available
    return "ok"


@router.get("/ready", responses={503: {"description": "A dependency is unavailable"}})
def readiness(settings: SettingsDep, sessions: Annotated[SessionFactory, Depends(get_sessions)]):
    checks = {}
    for name, check in (
        ("database", lambda: _check_database(sessions)),
        ("storage", lambda: _check_storage(settings)),
        ("ffmpeg", _check_ffmpeg),
    ):
        try:
            checks[name] = check()
        except Exception as exc:  # report every failing dependency, not just the first
            checks[name] = f"error: {type(exc).__name__}"
    ok = all(v == "ok" for v in checks.values())
    return JSONResponse({"status": "ok" if ok else "unavailable", "checks": checks}, status_code=200 if ok else 503)
