import os

import pymupdf
import pytest
from fastapi.testclient import TestClient

from app.config import Settings, get_settings
from app.main import create_app


def make_pdf(pages: list[list[str]], *, title: str | None = None, password: str | None = None) -> bytes:
    """Build a PDF in memory. Each page is a list of paragraphs placed top to bottom."""
    doc = pymupdf.open()
    for paragraphs in pages:
        page = doc.new_page()
        y = 72
        for para in paragraphs:
            rect = pymupdf.Rect(72, y, page.rect.width - 72, y + 120)
            page.insert_textbox(rect, para, fontsize=11)
            y += 140
    if title:
        doc.set_metadata({"title": title})
    kwargs = {}
    if password:
        kwargs = {"encryption": pymupdf.PDF_ENCRYPT_AES_256, "user_pw": password, "owner_pw": password}
    data = doc.tobytes(**kwargs)
    doc.close()
    return data


@pytest.fixture
def pdf_factory():
    return make_pdf


# Set READLESS_TEST_DATABASE_URL (e.g. postgresql+psycopg://user:pw@localhost:5432/readless_test)
# to run the suite against PostgreSQL instead of a per-test SQLite file. CI does both.
TEST_DATABASE_URL = os.environ.get("READLESS_TEST_DATABASE_URL")


@pytest.fixture
def settings(tmp_path) -> Settings:
    return Settings(
        data_dir=tmp_path,
        max_upload_mb=1,
        max_pages=5,
        tts_engine="silent",
        max_video_pages=3,
        database_url=TEST_DATABASE_URL,
    )


@pytest.fixture(autouse=True)
def _clean_shared_database():
    """A shared PostgreSQL database must be emptied between tests (SQLite files are per test)."""
    if TEST_DATABASE_URL:
        from sqlalchemy import text

        from app.db import get_session_factory

        with get_session_factory(TEST_DATABASE_URL)() as s, s.begin():
            s.execute(text("TRUNCATE reading_progress, documents RESTART IDENTITY CASCADE"))
    yield


@pytest.fixture
def client(settings):
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    with TestClient(app) as c:
        yield c


@pytest.fixture(autouse=True)
def _close_databases():
    """Release SQLite files after each test (Windows can't delete open files)."""
    yield
    from app.db import dispose_all

    dispose_all()
