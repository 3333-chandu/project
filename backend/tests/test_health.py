from app import __version__


def test_liveness(client):
    assert client.get("/api/health").json() == {"status": "ok", "version": __version__}


def test_readiness_reports_each_dependency(client):
    res = client.get("/api/health/ready")
    assert res.status_code == 200
    assert res.json() == {"status": "ok", "checks": {"database": "ok", "storage": "ok", "ffmpeg": "ok"}}


def test_readiness_fails_when_storage_is_not_writable(client, settings, monkeypatch):
    from app.api import health

    def broken(_settings):
        raise PermissionError("read-only file system")

    monkeypatch.setattr(health, "_check_storage", broken)
    res = client.get("/api/health/ready")
    assert res.status_code == 503
    body = res.json()
    assert body["status"] == "unavailable"
    assert body["checks"]["storage"] == "error: PermissionError"
    assert body["checks"]["database"] == "ok"


def test_api_docs_can_be_disabled(settings):
    from fastapi.testclient import TestClient

    from app.config import get_settings
    from app.main import create_app

    get_settings.cache_clear()
    import os

    os.environ["READLESS_ENABLE_DOCS"] = "false"
    try:
        app = create_app()
        app.dependency_overrides[get_settings] = lambda: settings
        with TestClient(app) as c:
            assert c.get("/api/docs").status_code == 404
            assert c.get("/api/health").status_code == 200
    finally:
        del os.environ["READLESS_ENABLE_DOCS"]
        get_settings.cache_clear()
