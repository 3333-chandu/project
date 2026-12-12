import time


def _upload(client, data):
    res = client.post("/api/documents", files={"file": ("doc.pdf", data, "application/pdf")})
    assert res.status_code == 201, res.text
    return res.json()["id"]


def _wait(client, doc_id, job_id, timeout=90):
    deadline = time.time() + timeout
    while time.time() < deadline:
        job = client.get(f"/api/documents/{doc_id}/videos/{job_id}").json()
        if job["status"] in ("completed", "failed"):
            return job
        time.sleep(0.2)
    raise AssertionError(f"job did not finish: {job}")


def test_voices_endpoint_uses_configured_engine(client):
    voices = client.get("/api/tts/voices").json()
    assert voices == [{"id": "silent", "name": "Silent (no speech engine)", "languages": []}]


def test_generate_download_and_delete_video(client, pdf_factory):
    doc_id = _upload(client, pdf_factory([["Hello world. Second sentence."], ["Page two."]]))
    res = client.post(f"/api/documents/{doc_id}/videos", json={"rate": 1.25})
    assert res.status_code == 202, res.text
    job = res.json()
    assert job["status"] == "queued"
    assert (job["start_page"], job["end_page"], job["rate"]) == (1, 2, 1.25)

    done = _wait(client, doc_id, job["id"])
    assert done["status"] == "completed", done
    assert done["progress"] == 1.0
    assert done["sentence_count"] == 3
    assert done["duration_seconds"] > 3

    video = client.get(f"/api/documents/{doc_id}/videos/{job['id']}/video.mp4")
    assert video.status_code == 200
    assert video.headers["content-type"] == "video/mp4"
    assert video.content[4:8] == b"ftyp"  # MP4 signature

    # Range requests let the browser seek.
    part = client.get(f"/api/documents/{doc_id}/videos/{job['id']}/video.mp4", headers={"Range": "bytes=0-99"})
    assert part.status_code == 206 and len(part.content) == 100

    vtt = client.get(f"/api/documents/{doc_id}/videos/{job['id']}/captions.vtt")
    assert vtt.status_code == 200 and vtt.text.startswith("WEBVTT")
    assert "Hello world." in vtt.text and "Page two." in vtt.text

    assert [j["id"] for j in client.get(f"/api/documents/{doc_id}/videos").json()] == [job["id"]]
    assert client.delete(f"/api/documents/{doc_id}/videos/{job['id']}").status_code == 204
    assert client.get(f"/api/documents/{doc_id}/videos").json() == []


def test_page_range_validation(client, pdf_factory):
    doc_id = _upload(client, pdf_factory([["a"], ["b"], ["c"], ["d"]]))
    url = f"/api/documents/{doc_id}/videos"
    assert client.post(url, json={"start_page": 5}).status_code == 422
    assert client.post(url, json={"start_page": 3, "end_page": 2}).status_code == 422
    too_long = client.post(url, json={"start_page": 1, "end_page": 4})  # limit is 3 in tests
    assert too_long.status_code == 422 and "at most 3" in too_long.json()["detail"]
    assert client.post(url, json={"rate": 3}).status_code == 422
    assert client.post(url, json={"voice": "nope"}).status_code == 422


def test_default_range_is_capped_to_the_limit(client, pdf_factory):
    doc_id = _upload(client, pdf_factory([["a page"]] * 5))
    job = client.post(f"/api/documents/{doc_id}/videos", json={}).json()
    assert (job["start_page"], job["end_page"]) == (1, 3)
    _wait(client, doc_id, job["id"])


def test_failed_job_reports_a_readable_error(client, pdf_factory):
    doc_id = _upload(client, pdf_factory([["Text."], []]))
    job = client.post(f"/api/documents/{doc_id}/videos", json={"start_page": 2, "end_page": 2}).json()
    done = _wait(client, doc_id, job["id"])
    assert done["status"] == "failed"
    assert "no text" in done["error"]
    # Files of an unfinished video are not served.
    assert client.get(f"/api/documents/{doc_id}/videos/{job['id']}/video.mp4").status_code == 404


def test_only_one_active_job_per_document_and_delete_is_blocked(client, pdf_factory):
    doc_id = _upload(client, pdf_factory([["Some text to narrate."] * 3] * 3))
    first = client.post(f"/api/documents/{doc_id}/videos", json={}).json()
    second = client.post(f"/api/documents/{doc_id}/videos", json={})
    if client.get(f"/api/documents/{doc_id}/videos/{first['id']}").json()["status"] in ("queued", "running"):
        assert second.status_code == 409
        assert client.delete(f"/api/documents/{doc_id}").status_code == 409
    _wait(client, doc_id, first["id"])
    assert client.delete(f"/api/documents/{doc_id}").status_code == 204


def test_cancel_running_job(client, pdf_factory):
    doc_id = _upload(client, pdf_factory([["Words to narrate here."] * 3] * 3))
    job = client.post(f"/api/documents/{doc_id}/videos", json={}).json()
    assert client.delete(f"/api/documents/{doc_id}/videos/{job['id']}").status_code == 204
    deadline = time.time() + 60
    while time.time() < deadline and client.get(f"/api/documents/{doc_id}/videos").json():
        listed = client.get(f"/api/documents/{doc_id}/videos").json()
        if listed and listed[0]["status"] in ("completed", "failed"):
            break  # finished before the cancel landed: allowed, but must not be "running"
        time.sleep(0.2)
    listed = client.get(f"/api/documents/{doc_id}/videos").json()
    assert all(j["status"] != "running" for j in listed)


def test_unknown_ids_return_404(client, pdf_factory):
    doc_id = _upload(client, pdf_factory([["x"]]))
    assert client.get(f"/api/documents/{'0' * 32}/videos").status_code == 404
    assert client.post(f"/api/documents/{'0' * 32}/videos", json={}).status_code == 404
    assert client.get(f"/api/documents/{doc_id}/videos/{'0' * 32}").status_code == 404
    assert client.get(f"/api/documents/{doc_id}/videos/not-an-id/video.mp4").status_code == 404


def test_interrupted_jobs_are_marked_failed_on_restart(settings, pdf_factory):
    from fastapi.testclient import TestClient

    from app.config import get_settings
    from app.main import create_app
    from app.schemas import VideoJob

    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    with TestClient(app) as c:
        doc_id = _upload(c, pdf_factory([["x"]]))
        folder = settings.data_dir / "documents" / doc_id / "videos" / ("b" * 32)
        folder.mkdir(parents=True)
        stale = VideoJob(
            id="b" * 32,
            document_id=doc_id,
            status="running",
            start_page=1,
            end_page=1,
            created_at="2026-01-01T00:00:00Z",
            updated_at="2026-01-01T00:00:00Z",
        )
        (folder / "job.json").write_text(stale.model_dump_json(), encoding="utf-8")

    app2 = create_app()
    app2.dependency_overrides[get_settings] = lambda: settings
    with TestClient(app2) as c:
        job = c.get(f"/api/documents/{doc_id}/videos/{'b' * 32}").json()
        assert job["status"] == "failed" and "restarted" in job["error"]


def test_locked_status_file_does_not_fail_the_video(client, pdf_factory, monkeypatch):
    """Sync tools/antivirus can briefly lock job.json on Windows ("Access is denied").
    Transient locks are retried; a lock during a progress update is skipped."""
    from pathlib import Path

    real_replace = Path.replace
    calls = {"n": 0}

    def flaky_replace(self, target):
        if self.name == "job.json.tmp":
            calls["n"] += 1
            if calls["n"] % 3:  # two out of every three attempts fail
                raise PermissionError(5, "Access is denied")
        return real_replace(self, target)

    monkeypatch.setattr(Path, "replace", flaky_replace)
    doc_id = _upload(client, pdf_factory([["Locked files should not break videos."]]))
    job = client.post(f"/api/documents/{doc_id}/videos", json={}).json()
    done = _wait(client, doc_id, job["id"])
    assert done["status"] == "completed", done
    assert calls["n"] > 3  # the retries really happened


def test_permanently_locked_progress_updates_are_skipped(settings, monkeypatch, pdf_factory):
    """If job.json stays locked during progress updates, generation still finishes."""
    from app.video import jobs as jobs_module

    monkeypatch.setattr(jobs_module, "_WRITE_BACKOFF_S", 0.001)
    real_write = jobs_module._atomic_write
    state = {"running": False}

    def write(path, text, retries=jobs_module._WRITE_RETRIES):
        if '"status":"running"' in text:
            if state["running"]:
                raise PermissionError(5, "Access is denied")  # every progress tick is locked
            state["running"] = True  # ...but let the first "running" write through
        return real_write(path, text, retries)

    monkeypatch.setattr(jobs_module, "_atomic_write", write)

    from fastapi.testclient import TestClient

    from app.config import get_settings
    from app.main import create_app

    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    with TestClient(app) as c:
        doc_id = _upload(c, pdf_factory([["Progress writes fail, the video does not."]]))
        job = c.post(f"/api/documents/{doc_id}/videos", json={}).json()
        assert _wait(c, doc_id, job["id"])["status"] == "completed"
