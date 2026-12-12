"""Database access (SQLAlchemy 2.0).

SQLite by default, PostgreSQL by changing READLESS_DATABASE_URL. The schema is managed
with Alembic migrations (backend/migrations), applied automatically at startup so local
setup needs no extra step.
"""

import threading
from collections.abc import Callable
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from app.config import BACKEND_ROOT

SessionFactory = Callable[[], Session]

_lock = threading.Lock()
_factories: dict[str, sessionmaker] = {}


def _ensure_sqlite_dir(url: str) -> None:
    """SQLite creates the file but not its folder (e.g. a fresh data directory)."""
    if url.startswith("sqlite:///") and url != "sqlite:///:memory:":
        Path(url.removeprefix("sqlite:///")).parent.mkdir(parents=True, exist_ok=True)


def _make_engine(url: str) -> Engine:
    if url.startswith("sqlite"):
        engine = create_engine(url, connect_args={"check_same_thread": False, "timeout": 15})

        @event.listens_for(engine, "connect")
        def _sqlite_pragmas(dbapi_conn, _record):
            cur = dbapi_conn.cursor()
            cur.execute("PRAGMA foreign_keys=ON")  # enforce ON DELETE CASCADE
            cur.execute("PRAGMA journal_mode=WAL")  # readers don't block the writer
            cur.close()

        return engine
    return create_engine(url, pool_pre_ping=True)


def alembic_config(url: str) -> Config:
    cfg = Config(str(BACKEND_ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_ROOT / "migrations"))
    cfg.set_main_option("sqlalchemy.url", url.replace("%", "%%"))
    cfg.attributes["skip_logging"] = True  # don't let Alembic reconfigure the app's logging
    return cfg


def migrate(url: str, revision: str = "head") -> None:
    _ensure_sqlite_dir(url)
    command.upgrade(alembic_config(url), revision)


def get_session_factory(url: str) -> sessionmaker:
    """One engine per database URL, migrated to the latest schema on first use."""
    with _lock:
        factory = _factories.get(url)
        if factory is None:
            migrate(url)
            factory = sessionmaker(bind=_make_engine(url), expire_on_commit=False)
            _factories[url] = factory
        return factory


def dispose_all() -> None:
    with _lock:
        for factory in _factories.values():
            factory.kw["bind"].dispose()
        _factories.clear()
