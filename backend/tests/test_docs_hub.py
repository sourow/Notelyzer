"""End-to-end tests for the Live /docs hub, visibility windows, team avatars, and privacy."""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timedelta, timezone
from io import BytesIO

import pymupdf
import pytest
from fastapi.testclient import TestClient
from PIL import Image

import app
from config import settings
from service import db, docs_service, document_repository


@pytest.fixture
def client(monkeypatch):
    app.app.dependency_overrides.clear()
    docs_service._ollama_cache.clear()
    monkeypatch.setattr(settings, "DOCS_ADMIN_EMAIL", "")
    monkeypatch.setattr(settings, "DOCS_ENABLED_DEFAULT", True)
    monkeypatch.setattr(docs_service, "_probe_ollama_reachable", lambda: False)
    with TestClient(app.app) as c:
        yield c


def _register(client: TestClient, email: str, password: str = "secure-password-123") -> dict:
    response = client.post("/api/auth/register", json={"email": email, "password": password})
    assert response.status_code == 201, response.text
    return response.json()


def _login(client: TestClient, email: str, password: str = "secure-password-123") -> dict:
    response = client.post("/api/auth/login", json={"email": email, "password": password})
    assert response.status_code == 200, response.text
    return response.json()


def _png_bytes(width: int, height: int, color=(19, 93, 82)) -> bytes:
    buf = BytesIO()
    Image.new("RGB", (width, height), color).save(buf, format="PNG")
    return buf.getvalue()


def _pdf_bytes(text: str) -> bytes:
    with pymupdf.open() as doc:
        doc.new_page().insert_text((40, 40), text)
        return doc.tobytes()


def test_route_separation_docs_vs_swagger(client):
    hub = client.get("/docs")
    assert hub.status_code == 200
    assert "text/html" in hub.headers["content-type"]
    assert "Live Documentation" in hub.text
    assert "swagger-ui" not in hub.text.lower()
    assert hub.headers["cache-control"] == "no-store"

    alias = client.get("/docs.html")
    assert alias.status_code == 200
    assert "Live Documentation" in alias.text

    swagger = client.get("/api/docs")
    assert swagger.status_code == 200
    assert "swagger-ui" in swagger.text.lower()


def test_visibility_toggle_and_schedule_windows(client):
    assert client.get("/docs").status_code == 200
    public = client.get("/api/docs-hub/public")
    assert public.status_code == 200
    assert public.json()["visibility"]["status"] == "public"
    assert public.json()["is_admin"] is False
    assert public.json()["is_authenticated"] is False
    assert len(public.json()["sections"]) == 8

    _register(client, "admin@example.com")
    off = client.put(
        "/api/docs-hub/settings",
        json={"is_enabled": False, "visible_from": None, "visible_until": None, "product_tagline": "Tag"},
    )
    assert off.status_code == 200
    assert off.json()["status"] == "disabled"

    # Admin can still preview /docs while OFF.
    assert client.get("/docs").status_code == 200
    admin_pub = client.get("/api/docs-hub/public")
    assert admin_pub.status_code == 200
    assert admin_pub.json()["visibility"]["status"] == "disabled"
    assert admin_pub.json()["is_admin"] is True
    assert admin_pub.json()["is_authenticated"] is True

    added = client.post(
        "/api/docs-hub/team",
        data={"name": "Ada", "role": "Engineer"},
        files={"avatar": ("ada.png", _png_bytes(400, 200), "image/png")},
    )
    assert added.status_code == 201
    avatar_url = added.json()["avatar_url"]
    assert client.get(avatar_url).status_code == 200

    # Signed-out visitor receives 404 everywhere (including /docs.html bypass and avatar).
    client.post("/api/auth/logout")
    assert client.get("/docs").status_code == 404
    assert client.get("/docs.html").status_code == 404
    assert client.get("/api/docs-hub/public").status_code == 404
    assert client.get(avatar_url).status_code == 404

    # Non-admin second user also gets 404 while OFF, with session-clearing admin sign-in button.
    _register(client, "member@example.com")
    denied_page = client.get("/docs")
    assert denied_page.status_code == 404
    assert 'id="admin-signin-btn"' in denied_page.text
    assert "/api/auth/logout" in denied_page.text
    assert "/login.html?next=%2Fdocs" in denied_page.text
    assert client.get("/docs.html").status_code == 404
    assert client.get("/api/docs-hub/public").status_code == 404
    assert client.get(avatar_url).status_code == 404

    _login(client, "admin@example.com")
    now = datetime.now(timezone.utc)
    future_start = (now + timedelta(hours=2)).isoformat()
    future_end = (now + timedelta(hours=4)).isoformat()
    past_start = (now - timedelta(hours=4)).isoformat()
    past_end = (now - timedelta(hours=2)).isoformat()
    active_start = (now - timedelta(hours=1)).isoformat()
    active_end = (now + timedelta(hours=1)).isoformat()

    assert client.put(
        "/api/docs-hub/settings",
        json={"is_enabled": True, "visible_from": future_end, "visible_until": future_start},
    ).status_code == 422

    r = client.put(
        "/api/docs-hub/settings",
        json={"is_enabled": True, "visible_from": future_start, "visible_until": future_end},
    )
    assert r.status_code == 200 and r.json()["status"] == "scheduled_upcoming"
    client.post("/api/auth/logout")
    assert client.get("/docs").status_code == 404
    assert client.get("/api/docs-hub/public").status_code == 404

    _login(client, "admin@example.com")
    r = client.put(
        "/api/docs-hub/settings",
        json={"is_enabled": True, "visible_from": past_start, "visible_until": past_end},
    )
    assert r.status_code == 200 and r.json()["status"] == "scheduled_expired"
    client.post("/api/auth/logout")
    assert client.get("/docs").status_code == 404

    _login(client, "admin@example.com")
    r = client.put(
        "/api/docs-hub/settings",
        json={"is_enabled": True, "visible_from": active_start, "visible_until": active_end},
    )
    assert r.status_code == 200 and r.json()["status"] == "scheduled_active"
    _login(client, "member@example.com")
    member_pub = client.get("/api/docs-hub/public")
    assert member_pub.status_code == 200
    assert member_pub.json()["is_admin"] is False
    assert member_pub.json()["is_authenticated"] is True
    client.post("/api/auth/logout")
    assert client.get("/docs").status_code == 200
    assert client.get("/api/docs-hub/public").json()["visibility"]["status"] == "scheduled_active"
    assert client.get(avatar_url).status_code == 200


def test_admin_authorization_and_csrf_protection(client, monkeypatch):
    assert client.put("/api/docs-hub/settings", json={"is_enabled": False}).status_code == 401
    assert client.put("/api/docs-hub/sections/problem", json={"title": "X", "body": "Y"}).status_code == 401
    assert client.post("/api/docs-hub/sections/reset").status_code == 401
    assert client.post("/api/docs-hub/team", data={"name": "A", "role": "B"}).status_code == 401

    _register(client, "first@example.com")
    client.post("/api/auth/logout")
    _register(client, "second@example.com")

    assert client.put("/api/docs-hub/settings", json={"is_enabled": False}).status_code == 403
    assert client.put("/api/docs-hub/sections/problem", json={"title": "X", "body": "Y"}).status_code == 403
    assert client.post("/api/docs-hub/sections/reset").status_code == 403
    assert client.post("/api/docs-hub/team", data={"name": "A", "role": "B"}).status_code == 403
    assert client.delete("/api/docs-hub/team/0123456789ab").status_code == 403

    monkeypatch.setattr(settings, "DOCS_ADMIN_EMAIL", "SECOND@example.com")
    assert client.put(
        "/api/docs-hub/settings",
        json={"is_enabled": True, "product_tagline": "Updated by configured admin"},
    ).status_code == 200

    assert client.put(
        "/api/docs-hub/settings",
        json={"is_enabled": False},
        headers={"Origin": "https://evil.example"},
    ).status_code == 403

    _login(client, "first@example.com")
    assert client.put("/api/docs-hub/settings", json={"is_enabled": False}).status_code == 403


def test_pitch_deck_edit_create_and_reset(client):
    _register(client, "admin@example.com")

    updated = client.put(
        "/api/docs-hub/sections/problem",
        json={
            "title": "Sharp New Problem Title",
            "subtitle": "Updated subtitle",
            "body": "Line one.\n\n• Bullet one\n• Bullet two",
        },
    )
    assert updated.status_code == 200

    sections = client.get("/api/docs-hub/public").json()["sections"]
    problem = next(s for s in sections if s["slug"] == "problem")
    assert problem["title"] == "Sharp New Problem Title"
    assert problem["subtitle"] == "Updated subtitle"

    assert client.put(
        "/api/docs-hub/sections/Bad Slug!",
        json={"title": "Invalid", "body": "Body"},
    ).status_code == 400

    custom = client.put(
        "/api/docs-hub/sections/demo_notes",
        json={"title": "Demo Notes", "body": "Walkthrough notes"},
    )
    assert custom.status_code == 200
    assert any(s["slug"] == "demo_notes" for s in client.get("/api/docs-hub/public").json()["sections"])

    reset = client.post("/api/docs-hub/sections/reset")
    assert reset.status_code == 200
    slugs = [s["slug"] for s in reset.json()["sections"]]
    assert len(slugs) == 8
    assert "demo_notes" not in slugs
    assert next(s for s in reset.json()["sections"] if s["slug"] == "problem")["title"] == "The Problem"


def test_team_crud_and_avatar_auto_resize(client):
    _register(client, "admin@example.com")

    created = client.post(
        "/api/docs-hub/team",
        data={
            "name": "Sourow",
            "role": "Founder & Engineer",
            "email": "sourow@example.com",
            "bio": "Building Notelyzer.",
        },
        files={"avatar": ("wide.png", _png_bytes(600, 300), "image/png")},
    )
    assert created.status_code == 201, created.text
    member = created.json()
    assert member["has_avatar"] is True
    assert member["avatar_url"].startswith(f"/api/docs-hub/team/{member['id']}/avatar")

    avatar = client.get(member["avatar_url"])
    assert avatar.status_code == 200
    assert avatar.headers["content-type"] == "image/jpeg"
    with Image.open(BytesIO(avatar.content)) as img:
        assert img.format == "JPEG"
        assert img.size == (256, 256)

    assert client.post(
        "/api/docs-hub/team",
        data={"name": "Bad", "role": "Role"},
        files={"avatar": ("bad.jpg", b"not-an-image", "image/jpeg")},
    ).status_code == 400

    assert client.post(
        "/api/docs-hub/team",
        data={"name": "Big", "role": "Role"},
        files={"avatar": ("big.png", b"\x00" * (docs_service.MAX_AVATAR_BYTES + 10), "image/png")},
    ).status_code == 413

    edited = client.put(
        f"/api/docs-hub/team/{member['id']}",
        data={
            "name": "Sourow Dev",
            "role": "Lead Architect",
            "email": "sourow@example.com",
            "bio": "Updated bio.",
            "remove_avatar": "true",
        },
    )
    assert edited.status_code == 200
    assert edited.json()["has_avatar"] is False
    assert edited.json()["avatar_url"] is None
    assert client.get(f"/api/docs-hub/team/{member['id']}/avatar").status_code == 404

    assert client.delete(f"/api/docs-hub/team/{member['id']}").status_code == 204
    assert client.delete(f"/api/docs-hub/team/{member['id']}").status_code == 404
    assert client.get("/api/docs-hub/public").json()["team"] == []


def test_live_telemetry_routes_and_privacy_isolation(client, monkeypatch):
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "super-secret-gemini-key")

    user = _register(client, "secret-student@example.com")
    upload = client.post(
        "/api/documents/upload",
        files={"file": ("secret-thesis-notes.pdf", _pdf_bytes("CONFIDENTIAL_PDF_TEXT"), "application/pdf")},
    )
    assert upload.status_code == 200
    doc_id = upload.json()["document_id"]

    document_repository.save_memory(
        doc_id,
        "Topics: CONFIDENTIAL_MEMORY_TEXT\nStruggles: None\nResolved: None\nNext: None",
        5,
        user_id=user["id"],
    )
    with db.transaction() as connection:
        connection.execute(
            "INSERT INTO term_hints(document_id, turn_id, term, created_at) VALUES (?, 1, 'SECRET_TERM', 1.0)",
            (doc_id,),
        )
        connection.execute(
            """INSERT INTO whiteboard_pages(
                id, document_id, page_index, source_page, title, prompt,
                notes_md, diagram_svg, sections_json, created_at
            ) VALUES ('wbpriv000001', ?, 1, 1, 'CONFIDENTIAL_WHITEBOARD_TITLE',
                      'CONFIDENTIAL_WHITEBOARD_PROMPT', 'CONFIDENTIAL_WHITEBOARD_NOTES',
                      '<svg></svg>', '{}', 2.0)""",
            (doc_id,),
        )

    client.post("/api/auth/logout")
    public = client.get("/api/docs-hub/public")
    assert public.status_code == 200
    payload = public.json()
    raw = json.dumps(payload)

    metrics = payload["live"]["metrics"]
    assert metrics["users_count"] == 1
    assert metrics["active_documents_count"] == 1
    assert metrics["total_pages_indexed"] == 1
    assert metrics["memory_summaries_count"] == 1
    assert metrics["term_hints_count"] == 1
    assert metrics["whiteboard_pages_count"] == 1
    assert metrics["db_size_bytes"] > 0

    runtime = payload["live"]["runtime"]
    assert runtime["gemini_configured"] is True
    assert runtime["whiteboard_model"] == settings.WHITEBOARD_MODEL
    assert runtime["max_upload_mb"] == settings.MAX_UPLOAD_MB

    apis = payload["live"]["apis"]
    by_path = {(a["method"], a["path"]): a["auth"] for a in apis}
    assert by_path[("GET", "/api/health")] == "public"
    assert by_path[("POST", "/api/documents/upload")] == "user"
    assert by_path[("POST", "/api/documents/{document_id}/whiteboard/explain")] == "user"
    assert by_path[("PATCH", "/api/documents/{document_id}/whiteboard/{page_id}")] == "user"
    assert by_path[("PUT", "/api/docs-hub/settings")] == "admin"
    assert by_path[("GET", "/api/docs-hub/public")] == "public"

    for sensitive in (
        "secret-student@example.com",
        "secret-thesis-notes.pdf",
        "CONFIDENTIAL_PDF_TEXT",
        "CONFIDENTIAL_MEMORY_TEXT",
        "CONFIDENTIAL_WHITEBOARD_TITLE",
        "CONFIDENTIAL_WHITEBOARD_PROMPT",
        "CONFIDENTIAL_WHITEBOARD_NOTES",
        "SECRET_TERM",
        "super-secret-gemini-key",
    ):
        assert sensitive not in raw, f"Sensitive data leaked into /api/docs-hub/public: {sensitive}"

    summaries = [e["summary"] for e in payload["live"]["events"]]
    assert any("Document uploaded (PDF, 1 page)" in s for s in summaries)
    assert any("Rolling study memory updated (5 turns tracked)" in s for s in summaries)
    assert any("Handwritten white page #1 generated (from PDF p.1)" in s for s in summaries)


def test_upgrades_existing_database_without_data_loss(tmp_path, monkeypatch):
    legacy_db = tmp_path / "legacy.db"
    conn = sqlite3.connect(legacy_db)
    conn.executescript(
        """
        CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at REAL NOT NULL);
        CREATE TABLE sessions (id TEXT PRIMARY KEY, created_at REAL NOT NULL, last_seen_at REAL NOT NULL, expires_at REAL NOT NULL);
        CREATE TABLE documents (
            id TEXT PRIMARY KEY, session_id TEXT, filename TEXT NOT NULL, doc_type TEXT NOT NULL,
            page_count INTEGER NOT NULL, source_mime TEXT NOT NULL, source_size INTEGER NOT NULL,
            source_sha256 TEXT NOT NULL, created_at REAL NOT NULL, last_access_at REAL NOT NULL,
            expires_at REAL NOT NULL, status TEXT NOT NULL DEFAULT 'active'
        );
        CREATE TABLE usage_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, ts REAL NOT NULL, model TEXT NOT NULL, input_tokens INTEGER, output_tokens INTEGER, cost_usd REAL);
        CREATE TABLE migration_sources (name TEXT PRIMARY KEY, completed_at REAL NOT NULL);
        INSERT INTO users(id, email, password_hash, created_at) VALUES ('u1', 'keep@example.com', 'hash', 1.0);
        """
    )
    conn.commit()
    conn.close()

    monkeypatch.setattr(settings, "DATABASE_PATH", legacy_db)
    docs_service.ensure_seeded()

    assert len(docs_service.list_sections()) == 8
    with db.transaction() as connection:
        row = connection.execute("SELECT email FROM users WHERE id='u1'").fetchone()
        assert row["email"] == "keep@example.com"
