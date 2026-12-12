import time


def _upload(client, pdf_factory, pages=3):
    data = pdf_factory([[f"Text on page {i + 1}."] for i in range(pages)])
    res = client.post("/api/documents", files={"file": ("doc.pdf", data, "application/pdf")})
    assert res.status_code == 201
    return res.json()["id"]


def test_new_document_has_no_progress(client, pdf_factory):
    doc_id = _upload(client, pdf_factory)
    assert client.get(f"/api/documents/{doc_id}/progress").json() == {
        "document_id": doc_id,
        "last_mode": None,
        "modes": {},
    }
    summary = client.get(f"/api/documents/{doc_id}").json()
    assert summary["progress_percent"] is None and summary["last_mode"] is None


def test_save_and_update_progress_per_mode(client, pdf_factory):
    doc_id = _upload(client, pdf_factory)
    url = f"/api/documents/{doc_id}/progress"

    res = client.put(f"{url}/read", json={"page": 2, "block": 0, "percent": 40})
    assert res.status_code == 200
    assert res.json()["mode"] == "read" and res.json()["page"] == 2

    client.put(f"{url}/listen", json={"page": 3, "block": 0, "char_offset": 5, "percent": 75.5})
    client.put(f"{url}/read", json={"page": 3, "block": 0, "percent": 90})  # update, not duplicate

    progress = client.get(url).json()
    assert progress["last_mode"] == "read"
    assert set(progress["modes"]) == {"read", "listen"}
    assert progress["modes"]["read"]["page"] == 3
    assert progress["modes"]["listen"]["char_offset"] == 5

    # The library shows the most recent position.
    listed = client.get("/api/documents").json()[0]
    assert (listed["last_mode"], listed["progress_percent"]) == ("read", 90)
    assert listed["last_read_at"] is not None


def test_watch_progress_needs_a_video_position(client, pdf_factory):
    doc_id = _upload(client, pdf_factory)
    url = f"/api/documents/{doc_id}/progress/watch"
    assert client.put(url, json={"percent": 10}).status_code == 422
    ok = client.put(url, json={"video_job_id": "a" * 32, "video_time": 12.5, "percent": 20})
    assert ok.status_code == 200 and ok.json()["video_time"] == 12.5


def test_progress_validation(client, pdf_factory):
    doc_id = _upload(client, pdf_factory)
    url = f"/api/documents/{doc_id}/progress"
    assert client.put(f"{url}/read", json={"percent": 5}).status_code == 422  # no page
    assert client.put(f"{url}/read", json={"page": 9}).status_code == 422  # beyond the document
    assert client.put(f"{url}/read", json={"page": 0}).status_code == 422
    assert client.put(f"{url}/read", json={"page": 1, "percent": 101}).status_code == 422
    assert client.put(f"{url}/fly", json={"page": 1}).status_code == 422  # unknown mode
    assert client.put(f"{url}/watch", json={"video_job_id": "../x", "video_time": 1}).status_code == 422
    assert client.put(f"/api/documents/{'0' * 32}/progress/read", json={"page": 1}).status_code == 404


def test_reset_progress(client, pdf_factory):
    doc_id = _upload(client, pdf_factory)
    url = f"/api/documents/{doc_id}/progress"
    client.put(f"{url}/read", json={"page": 2})
    assert client.delete(url).status_code == 204
    assert client.get(url).json()["modes"] == {}


def test_library_orders_by_recent_reading(client, pdf_factory):
    first = _upload(client, pdf_factory)
    second = _upload(client, pdf_factory)
    assert [d["id"] for d in client.get("/api/documents").json()] == [second, first]
    time.sleep(0.01)
    client.put(f"/api/documents/{first}/progress/read", json={"page": 1})
    assert [d["id"] for d in client.get("/api/documents").json()] == [first, second]


def test_deleting_a_document_deletes_its_progress(client, pdf_factory, settings):
    from sqlalchemy import create_engine, text

    doc_id = _upload(client, pdf_factory)
    client.put(f"/api/documents/{doc_id}/progress/read", json={"page": 1})
    assert client.delete(f"/api/documents/{doc_id}").status_code == 204
    engine = create_engine(settings.resolved_database_url)
    with engine.connect() as conn:
        assert conn.execute(text("SELECT COUNT(*) FROM reading_progress")).scalar() == 0
    engine.dispose()
