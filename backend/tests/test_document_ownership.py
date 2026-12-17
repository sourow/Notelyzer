"""Schema and behavior contracts for user-owned persistent documents."""
import sqlite3

import pymupdf
import pytest
from fastapi.testclient import TestClient

from app import app
from config import settings
from scripts.migrate_uploads_to_sqlite import migrate_uploads
from service import ai_service, db, document_repository, document_service, usage_logger


DOC_ID = "0123456789ab"
OTHER_DOC_ID = "0123456789cd"
USER_ID = "user-one"
OTHER_USER_ID = "user-two"


def _create_old_database(account_count):
    with sqlite3.connect(settings.DATABASE_PATH) as connection:
        connection.execute(
            "CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, "
            "password_hash TEXT NOT NULL, created_at REAL NOT NULL)"
        )
        for user_id in (USER_ID, OTHER_USER_ID)[:account_count]:
            connection.execute(
                "INSERT INTO users VALUES (?, ?, 'hash', 1)",
                (user_id, f"{user_id}@example.com"),
            )
        connection.execute(
            """CREATE TABLE documents (
                id TEXT PRIMARY KEY,
                session_id TEXT,
                filename TEXT NOT NULL,
                doc_type TEXT NOT NULL,
                page_count INTEGER NOT NULL,
                source_mime TEXT NOT NULL,
                source_size INTEGER NOT NULL,
                source_sha256 TEXT NOT NULL,
                created_at REAL NOT NULL,
                last_access_at REAL NOT NULL,
                expires_at REAL NOT NULL,
                status TEXT NOT NULL DEFAULT 'active'
            )"""
        )
        connection.execute(
            "INSERT INTO documents VALUES (?, NULL, 'study.pdf', 'pdf', 1, "
            "'application/pdf', 6, 'hash', 100, 100, 0, 'active')",
            (DOC_ID,),
        )
        connection.execute(
            """CREATE TABLE usage_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                ts REAL NOT NULL,
                model TEXT NOT NULL,
                input_tokens INTEGER,
                output_tokens INTEGER,
                cost_usd REAL
            )"""
        )
        connection.execute("INSERT INTO usage_logs(ts, model) VALUES (1, 'model')")


def test_single_account_receives_legacy_document_and_usage():
    _create_old_database(account_count=1)

    with db.transaction() as connection:
        document = connection.execute(
            "SELECT user_id, persistent FROM documents WHERE id=?", (DOC_ID,)
        ).fetchone()
        usage = connection.execute("SELECT user_id FROM usage_logs").fetchone()

    assert document["user_id"] == USER_ID
    assert document["persistent"] == 1
    assert usage["user_id"] == USER_ID


def test_multiple_accounts_never_receive_automatic_ownership():
    _create_old_database(account_count=2)

    with db.transaction() as connection:
        document = connection.execute(
            "SELECT user_id, persistent FROM documents WHERE id=?", (DOC_ID,)
        ).fetchone()
        usage = connection.execute("SELECT user_id FROM usage_logs").fetchone()

    assert document["user_id"] is None
    assert document["persistent"] == 0
    assert usage["user_id"] is None


def test_expiry_sweep_preserves_persistent_document_only():
    _create_old_database(account_count=1)
    with db.transaction() as connection:
        connection.execute(
            "INSERT INTO documents(id, session_id, filename, doc_type, page_count, "
            "source_mime, source_size, source_sha256, created_at, last_access_at, "
            "expires_at, status) VALUES (?, NULL, 'temporary.pdf', 'pdf', 1, "
            "'application/pdf', 6, 'hash', 100, 100, 0, 'active')",
            (OTHER_DOC_ID,),
        )

    assert document_repository.sweep_expired() == 1

    with db.transaction() as connection:
        remaining = {
            row["id"]: row["persistent"]
            for row in connection.execute("SELECT id, persistent FROM documents")
        }
    assert remaining == {DOC_ID: 1}


@pytest.fixture
def real_clients():
    app.dependency_overrides.clear()
    with TestClient(app) as client_a, TestClient(app) as client_b:
        yield client_a, client_b
    app.dependency_overrides.clear()


def _register(client, email):
    response = client.post(
        "/api/auth/register",
        json={"email": email, "password": "a-long-test-password"},
    )
    assert response.status_code == 201, response.text
    return response.json()


def _pdf_bytes(text):
    with pymupdf.open() as document:
        document.new_page().insert_text((40, 40), text)
        return document.tobytes()


def _upload(client, filename="study.pdf", text="Private study text"):
    response = client.post(
        "/api/documents/upload",
        files={"file": (filename, _pdf_bytes(text), "application/pdf")},
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_upload_stores_authenticated_owner_and_is_persistent(real_clients):
    client_a, _ = real_clients
    user = _register(client_a, "a@example.com")

    uploaded = _upload(client_a)

    with db.transaction() as connection:
        stored = connection.execute(
            "SELECT user_id, persistent FROM documents WHERE id=?",
            (uploaded["document_id"],),
        ).fetchone()
    assert stored["user_id"] == user["id"]
    assert stored["persistent"] == 1


def test_foreign_document_file_delete_and_passage_return_404(real_clients, monkeypatch):
    client_a, client_b = real_clients
    _register(client_a, "a@example.com")
    document_id = _upload(client_a)["document_id"]
    _register(client_b, "b@example.com")
    monkeypatch.setattr(settings, "LOCAL_EVIDENCE_ENABLED", True)

    assert client_b.get(f"/api/documents/{document_id}/file").status_code == 404
    assert client_b.delete(f"/api/documents/{document_id}").status_code == 404
    passage = client_b.post(
        f"/api/documents/{document_id}/supporting-passage",
        json={"query": "Private", "scope": "open_document", "anchor_page": 1},
    )
    assert passage.status_code == 404
    assert client_a.get(f"/api/documents/{document_id}/file").status_code == 200


def test_foreign_tutor_requests_stop_before_provider(real_clients, monkeypatch):
    client_a, client_b = real_clients
    _register(client_a, "a@example.com")
    document_id = _upload(client_a)["document_id"]
    _register(client_b, "b@example.com")

    def forbidden_provider(*args, **kwargs):
        raise AssertionError("provider must not be called for a foreign document")

    monkeypatch.setattr(ai_service, "stream_with_fallback", forbidden_provider)
    monkeypatch.setattr(ai_service, "stream_completion", forbidden_provider)

    asked = client_b.post(
        "/api/tutor/ask",
        json={"document_id": document_id, "page": 1, "question": "Explain"},
    )
    cropped = client_b.post(
        "/api/tutor/ask-crop",
        data={"document_id": document_id, "page": 1, "question": "Explain"},
        files={"crop": ("crop.png", b"not-an-image", "image/png")},
    )
    assert asked.status_code == 404
    assert cropped.status_code == 404


def test_history_and_usage_are_scoped_to_their_owner(real_clients):
    client_a, client_b = real_clients
    user_a = _register(client_a, "a@example.com")
    user_b = _register(client_b, "b@example.com")
    document_id = _upload(client_a)["document_id"]

    document_repository.append_turn(
        document_id, "user", "Private question", user_id=user_a["id"]
    )
    usage_logger.append(
        {"model": "test-model", "input_tokens": 1, "output_tokens": 1},
        user_id=user_a["id"],
    )

    assert document_repository.get_history(document_id, user_id=user_b["id"]) == []
    assert usage_logger.summarize(user_id=user_b["id"])["requests"] == 0
    assert len(document_repository.get_history(document_id, user_id=user_a["id"])) == 1
    assert usage_logger.summarize(user_id=user_a["id"])["requests"] == 1


def test_unowned_legacy_source_is_not_served(real_clients, tmp_path, monkeypatch):
    _, client_b = real_clients
    _register(client_b, "b@example.com")
    folder = tmp_path / "uploads" / DOC_ID
    folder.mkdir(parents=True)
    (folder / "source.pdf").write_bytes(_pdf_bytes("Legacy private text"))
    (folder / "pages.json").write_text(
        '{"filename":"legacy.pdf","doc_type":"pdf","page_count":1,'
        '"pages":[{"page":1,"text":"Legacy private text","has_text":true}]}',
        encoding="utf-8",
    )
    monkeypatch.setattr(document_service, "UPLOADS_ROOT", tmp_path / "uploads")

    assert client_b.get(f"/api/documents/{DOC_ID}/file").status_code == 404


def test_live_legacy_migration_requires_an_existing_owner(real_clients, tmp_path):
    client_a, _ = real_clients
    user = _register(client_a, "a@example.com")
    folder = tmp_path / "uploads" / DOC_ID
    folder.mkdir(parents=True)
    source = _pdf_bytes("Migrated private text")
    (folder / "source.pdf").write_bytes(source)
    (folder / "pages.json").write_text(
        '{"filename":"legacy.pdf","doc_type":"pdf","page_count":1,'
        '"pages":[{"page":1,"text":"Migrated private text","has_text":true}]}',
        encoding="utf-8",
    )

    result = migrate_uploads(tmp_path / "uploads", owner_email="a@example.com")

    assert result["documents_migrated"] == 1
    with db.transaction() as connection:
        stored = connection.execute(
            "SELECT user_id, persistent FROM documents WHERE id=?", (DOC_ID,)
        ).fetchone()
    assert stored["user_id"] == user["id"]
    assert stored["persistent"] == 1
