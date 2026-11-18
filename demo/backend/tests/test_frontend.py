"""Frontend static mount (Task 4): / serves the vanilla-JS frontend."""
from fastapi.testclient import TestClient

import app


def test_root_serves_index_html():
    client = TestClient(app.app)
    r = client.get("/")
    assert r.status_code == 200
    assert "text/html" in r.headers["content-type"]
    assert "Notelyzer" in r.text


def test_api_still_reaches_routers_after_mount():
    client = TestClient(app.app)
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}
