"""Contract tests for SQLite document, history, and usage storage."""
import hashlib

import pymupdf
import pytest
from fastapi.testclient import TestClient

from app import app
from config import settings
from scripts.migrate_uploads_to_sqlite import migrate_uploads
from service import auth_service, db, document_repository, document_service, usage_logger


DOC_ID = "0123456789ab"
MIME = "application/pdf"
OWNER = "test-user"


def payload(page_count=1):
    return {
        "filename": "équations.pdf",
        "doc_type": "pdf",
        "page_count": page_count,
        "pages": [
            {"page": number, "text": f"Page {number} text", "has_text": True}
            for number in range(1, page_count + 1)
        ],
    }


def create_source(size):
    return bytes((index % 251 for index in range(size)))


def test_source_roundtrip_chunks_and_metadata(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "documents.db")
    monkeypatch.setattr(settings, "DB_CHUNK_SIZE_BYTES", 17)
    source = create_source(36)
    document_repository.create_document(DOC_ID, payload(), source, MIME, user_id=OWNER)

    assert document_repository.load_document(DOC_ID, user_id=OWNER) == {"document_id": DOC_ID, **payload()}
    assert document_repository.source_metadata(DOC_ID, user_id=OWNER) == (MIME, len(source))
    assert b"".join(document_repository.iter_source_chunks(DOC_ID, user_id=OWNER)) == source
    chunks = list(document_repository.iter_source_chunks(DOC_ID, user_id=OWNER))
    assert [len(chunk) for chunk in chunks] == [17, 17, 2]
    row = db.transaction()
    with row as connection:
        stored_hash = connection.execute(
            "SELECT source_sha256 FROM documents WHERE id=?", (DOC_ID,)
        ).fetchone()[0]
    assert stored_hash == hashlib.sha256(source).hexdigest()


def test_failed_page_insert_rolls_back_document_and_chunks(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "documents.db")
    monkeypatch.setattr(settings, "DB_CHUNK_SIZE_BYTES", 4)
    source = create_source(20)

    def fail_insert(connection, document_id, pages):
        raise RuntimeError("simulated page failure")

    monkeypatch.setattr(document_repository, "_insert_pages", fail_insert)
    with pytest.raises(RuntimeError, match="simulated page failure"):
        document_repository.create_document(DOC_ID, payload(), source, MIME, user_id=OWNER)

    with db.transaction() as connection:
        assert connection.execute("SELECT COUNT(*) FROM documents").fetchone()[0] == 0
        assert connection.execute("SELECT COUNT(*) FROM document_chunks").fetchone()[0] == 0


def test_expiry_and_cascade_deletion(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "documents.db")
    document_repository.create_document(DOC_ID, payload(), b"source", MIME, user_id=OWNER)
    with db.transaction() as connection:
        connection.execute("UPDATE documents SET expires_at=0 WHERE id=?", (DOC_ID,))

    assert document_repository.sweep_expired() == 1
    with pytest.raises(FileNotFoundError):
        document_repository.load_document(DOC_ID, user_id=OWNER)
    assert document_repository.source_metadata(DOC_ID, user_id=OWNER) is None
    assert list(document_repository.iter_source_chunks(DOC_ID, user_id=OWNER)) == []


def test_history_is_persistent_and_bounded(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "documents.db")
    document_repository.create_document(DOC_ID, payload(), b"source", MIME, user_id=OWNER)
    for number in range(14):
        document_repository.append_turn(DOC_ID, "user", f"question {number}", user_id=OWNER)
        document_repository.append_turn(DOC_ID, "assistant", f"answer {number}", user_id=OWNER)

    history = document_repository.get_history(DOC_ID, limit=12, user_id=OWNER)
    assert len(history) == 12
    assert history[0]["content"] == "question 8"
    assert history[-1]["content"] == "answer 13"


def test_usage_aggregation_matches_existing_contract(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "documents.db")
    usage_logger.append({"model": "m1", "input_tokens": 100, "output_tokens": 50, "cost_usd": 0.05}, user_id=OWNER)
    usage_logger.append({"model": "m2", "input_tokens": None, "output_tokens": None, "cost_usd": None}, user_id=OWNER)
    usage_logger.append({"model": "m3", "input_tokens": 200, "output_tokens": 100, "cost_usd": 0.10}, user_id=OWNER)

    client = TestClient(app)
    response = client.get("/api/usage")
    assert response.status_code == 200
    body = response.json()
    assert body["requests"] == 3
    assert body["total_input_tokens"] == 300
    assert body["total_output_tokens"] == 150
    assert body["estimated_cost_usd"] == pytest.approx(0.15)


def test_sqlite_upload_stream_and_delete(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "documents.db")
    with pymupdf.open() as document:
        page = document.new_page()
        page.insert_text((40, 40), "SQLite source")
        source = document.tobytes()

    client = TestClient(app)
    uploaded = client.post(
        "/api/documents/upload",
        files={"file": ("sqlite.pdf", source, "application/pdf")},
    )
    assert uploaded.status_code == 200, uploaded.text
    document_id = uploaded.json()["document_id"]
    assert not (document_service.UPLOADS_ROOT / document_id).exists()

    original = client.get(f"/api/documents/{document_id}/file")
    assert original.status_code == 200
    assert original.content == source
    assert original.headers["content-length"] == str(len(source))
    assert original.headers["cache-control"] == "no-store"

    deleted = client.delete(f"/api/documents/{document_id}")
    assert deleted.status_code == 204
    assert client.get(f"/api/documents/{document_id}/file").status_code == 404
    assert client.delete(f"/api/documents/{document_id}").status_code == 404


def test_legacy_migration_is_idempotent(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "documents.db")
    folder = tmp_path / "uploads" / DOC_ID
    folder.mkdir(parents=True)
    source = b"original source bytes"
    (folder / "source.pdf").write_bytes(source)
    (folder / "pages.json").write_text(
        '{"filename":"study.pdf","doc_type":"pdf","page_count":1,"pages":[{"page":1,"text":"Hello","has_text":true}]}',
        encoding="utf-8",
    )

    owner, _ = auth_service.register("legacy@example.com", "my-test-password")
    first = migrate_uploads(tmp_path / "uploads", owner_email=owner["email"])
    assert first["documents_migrated"] == 1
    assert b"".join(document_repository.iter_source_chunks(DOC_ID, user_id=owner["id"])) == source
    second = migrate_uploads(tmp_path / "uploads", owner_email=owner["email"])
    assert second["documents_migrated"] == 0
    assert second["documents_skipped"] == 1


def test_usage_migration_is_idempotent(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "documents.db")
    usage_file = tmp_path / "usage.jsonl"
    usage_file.write_text('{"ts":1,"model":"m","input_tokens":1,"output_tokens":2,"cost_usd":0.01}\n', encoding="utf-8")

    owner, _ = auth_service.register("legacy@example.com", "my-test-password")
    first = migrate_uploads(tmp_path / "uploads", usage_file=usage_file, owner_email=owner["email"])
    assert first["usage_rows"] == 1
    assert document_repository.usage_summary(user_id=owner["id"])["requests"] == 1
    second = migrate_uploads(tmp_path / "uploads", usage_file=usage_file, owner_email=owner["email"])
    assert second["usage_rows"] == 0
    assert document_repository.usage_summary(user_id=owner["id"])["requests"] == 1


def test_database_sidecar_limit_is_enforced(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "documents.db")
    document_repository.create_document(DOC_ID, payload(), b"source", MIME, user_id=OWNER)
    with pytest.raises(ValueError, match="lookup size limit"):
        document_service.load_document(DOC_ID, max_bytes=2, user_id=OWNER)


def test_source_access_refreshes_idle_expiry(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "documents.db")
    document_repository.create_document(DOC_ID, payload(), b"source", MIME, user_id=OWNER)
    with db.transaction() as connection:
        connection.execute("UPDATE documents SET last_access_at=1, expires_at=2 WHERE id=?", (DOC_ID,))
    assert document_repository.source_metadata(DOC_ID, user_id=OWNER) == (MIME, 6)
    with db.transaction() as connection:
        refreshed = connection.execute(
            "SELECT last_access_at, expires_at FROM documents WHERE id=?", (DOC_ID,)
        ).fetchone()
    assert refreshed["last_access_at"] > 1
    assert refreshed["expires_at"] > 2
