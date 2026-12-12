import json

import pytest
from alembic import command
from sqlalchemy import create_engine, inspect, text

from app.db import alembic_config, get_session_factory, migrate
from app.schemas import DocumentContent, DocumentSummary, Page, TextBlock
from app.services.storage import DocumentStore
from tests.conftest import TEST_DATABASE_URL


def _url(tmp_path):
    return f"sqlite:///{(tmp_path / 'test.db').as_posix()}"


def test_migrations_upgrade_and_downgrade_cleanly(tmp_path):
    url = _url(tmp_path)
    migrate(url)
    engine = create_engine(url)
    tables = set(inspect(engine).get_table_names())
    assert {"documents", "reading_progress", "alembic_version"} <= tables
    uniques = inspect(engine).get_unique_constraints("reading_progress")
    assert any(set(u["column_names"]) == {"document_id", "reader_id", "mode"} for u in uniques)

    command.downgrade(alembic_config(url), "base")
    assert set(inspect(engine).get_table_names()) == {"alembic_version"}
    migrate(url)  # and back up again
    assert "documents" in inspect(engine).get_table_names()
    engine.dispose()


def _content(words="Hello there."):
    return DocumentContent(
        page_count=1,
        word_count=len(words.split()),
        pages=[Page(number=1, width=1, height=1, blocks=[TextBlock(index=0, text=words, bbox=(0, 0, 1, 1))])],
    )


def test_store_round_trip_and_ordering(tmp_path):
    store = DocumentStore(tmp_path, get_session_factory(_url(tmp_path)))
    a = store.save(filename="a.pdf", file_type="pdf", data=b"%PDF-a", content=_content())
    b = store.save(filename="b.pdf", file_type="pdf", data=b"%PDF-b", content=_content("Other words here."))
    assert store.get(a.id).content.pages[0].blocks[0].text == "Hello there."
    assert store.get_summary(b.id).word_count == 3
    assert [d.id for d in store.list()] == [b.id, a.id]  # newest first
    assert store.original_path(a.id).read_bytes() == b"%PDF-a"

    store.delete(a.id)
    assert [d.id for d in store.list()] == [b.id]
    assert not (tmp_path / "documents" / a.id).exists()


def test_documents_from_before_the_database_are_imported_once(tmp_path):
    # A document saved by Milestones 1–5: files + meta.json, no database row.
    doc_id = "c" * 32
    folder = tmp_path / "documents" / doc_id
    folder.mkdir(parents=True)
    (folder / "original.pdf").write_bytes(b"%PDF-old")
    (folder / "content.json").write_text(_content().model_dump_json(), encoding="utf-8")
    meta = DocumentSummary(
        id=doc_id,
        filename="old.pdf",
        file_type="pdf",
        size_bytes=8,
        page_count=1,
        word_count=2,
        title="Old Doc",
        created_at="2026-12-01T09:00:00Z",
    )
    (folder / "meta.json").write_text(meta.model_dump_json(), encoding="utf-8")
    # A broken leftover folder must be ignored, not crash the import.
    (tmp_path / "documents" / ("d" * 32)).mkdir()
    (tmp_path / "documents" / ("d" * 32) / "meta.json").write_text("{not json", encoding="utf-8")

    store = DocumentStore(tmp_path, get_session_factory(_url(tmp_path)))
    assert store.import_legacy_metadata() == 1
    assert store.import_legacy_metadata() == 0  # idempotent
    doc = store.get(doc_id)
    assert (doc.title, doc.filename) == ("Old Doc", "old.pdf")
    assert doc.created_at.isoformat().startswith("2026-12-01T09:00:00")
    assert doc.created_at.tzinfo is not None


def test_api_imports_legacy_documents_on_first_request(settings, tmp_path):
    from fastapi.testclient import TestClient

    from app.config import get_settings
    from app.main import create_app

    doc_id = "e" * 32
    folder = settings.data_dir / "documents" / doc_id
    folder.mkdir(parents=True)
    (folder / "original.pdf").write_bytes(b"%PDF-x")
    (folder / "content.json").write_text(_content().model_dump_json(), encoding="utf-8")
    (folder / "meta.json").write_text(
        json.dumps(
            {
                "id": doc_id,
                "filename": "legacy.pdf",
                "file_type": "pdf",
                "size_bytes": 6,
                "page_count": 1,
                "word_count": 2,
                "title": None,
                "created_at": "2026-12-01T09:00:00Z",
                "warnings": [],
            }
        ),
        encoding="utf-8",
    )

    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    with TestClient(app) as c:
        listed = c.get("/api/documents").json()
        assert [d["filename"] for d in listed] == ["legacy.pdf"]
        assert c.get(f"/api/documents/{doc_id}").status_code == 200


def test_fresh_data_directory_is_created(tmp_path):
    """First start on a new machine: neither the folder nor the database exists yet."""
    url = f"sqlite:///{(tmp_path / 'brand' / 'new' / 'readless.db').as_posix()}"
    factory = get_session_factory(url)
    with factory() as s:
        assert s.execute(text("SELECT COUNT(*) FROM documents")).scalar() == 0


@pytest.mark.skipif(not TEST_DATABASE_URL or not TEST_DATABASE_URL.startswith("postgresql"), reason="PostgreSQL only")
def test_postgres_migrations_round_trip():
    """The same migrations work on PostgreSQL (runs when READLESS_TEST_DATABASE_URL is set)."""
    from app.db import dispose_all

    dispose_all()
    command.downgrade(alembic_config(TEST_DATABASE_URL), "base")
    engine = create_engine(TEST_DATABASE_URL)
    assert "documents" not in inspect(engine).get_table_names()
    migrate(TEST_DATABASE_URL)
    assert {"documents", "reading_progress"} <= set(inspect(engine).get_table_names())
    engine.dispose()
