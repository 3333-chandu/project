"""Application settings, overridable through environment variables (prefix READLESS_)."""

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_ROOT = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="READLESS_", env_file=".env", extra="ignore")

    # Where uploaded originals and extracted content are stored.
    data_dir: Path = BACKEND_ROOT / "data"
    # Upload limits.
    max_upload_mb: int = 25
    max_pages: int = 1000
    # Comma-separated list of origins allowed to call the API from a browser.
    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"
    # Narration: "auto" = the natural voice if installed, otherwise the system voices;
    # "natural" = Kokoro (install with: python -m app.voice.download); "system" = the OS's built-in
    # voices via pyttsx3; "silent" = no speech (tests).
    tts_engine: str = "auto"
    # Folder holding the natural voices.
    models_dir: Path | None = None
    # Longest page range one video may cover (keeps generation time reasonable).
    max_video_pages: int = 50
    # SQLAlchemy URL. Default: SQLite file in data_dir. For PostgreSQL use e.g.
    # postgresql+psycopg://user:pass@host/readless (and `pip install "psycopg[binary]"`).
    database_url: str | None = None
    # Logging level: DEBUG, INFO, WARNING, ERROR.
    log_level: str = "INFO"
    # Serve interactive API docs at /api/docs (handy in development; optional in production).
    enable_docs: bool = True

    @property
    def resolved_models_dir(self) -> Path:
        return self.models_dir or BACKEND_ROOT / "models"

    @property
    def resolved_database_url(self) -> str:
        if self.database_url:
            return self.database_url
        return f"sqlite:///{(Path(self.data_dir) / 'readless.db').as_posix()}"

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
