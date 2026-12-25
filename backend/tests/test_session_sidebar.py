"""Tests for study session sidebar API routes, turn persistence, and memory isolation."""
import time

import pymupdf
import pytest
from fastapi.testclient import TestClient

from app import app
from config import settings
from service import document_repository


@pytest.fixture
def sidebar_clients(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "sidebar.db")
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


def _upload(client, filename, text="Study page content"):
    response = client.post(
        "/api/documents/upload",
        files={"file": (filename, _pdf_bytes(text), "application/pdf")},
    )
    assert response.status_code == 200, response.text
    return response.json()


def test_list_documents_scoped_to_owner_and_includes_memory_status(sidebar_clients):
    client_a, client_b = sidebar_clients
    user_a = _register(client_a, "alice@example.com")
    _register(client_b, "bob@example.com")

    doc1 = _upload(client_a, "calculus.pdf", "Derivatives")
    time.sleep(0.02)
    doc2 = _upload(client_a, "physics.pdf", "Kinematics")
    _upload(client_b, "bob-notes.pdf", "Secret")

    document_repository.save_memory(
        doc1["document_id"],
        "Topics: Derivatives\nStruggles: Chain rule\nResolved: Power rule\nNext: Practice",
        5,
        user_id=user_a["id"],
    )

    res_a = client_a.get("/api/documents")
    assert res_a.status_code == 200
    assert res_a.headers.get("cache-control") == "no-store"
    docs_a = res_a.json()["documents"]
    assert [d["document_id"] for d in docs_a] == [doc2["document_id"], doc1["document_id"]]

    by_id = {d["document_id"]: d for d in docs_a}
    assert by_id[doc1["document_id"]]["has_memory"] is True
    assert by_id[doc1["document_id"]]["memory_turn_count"] == 5
    assert by_id[doc1["document_id"]]["memory_updated_at"] is not None
    assert by_id[doc2["document_id"]]["has_memory"] is False
    assert by_id[doc2["document_id"]]["memory_turn_count"] == 0

    res_b = client_b.get("/api/documents")
    assert res_b.status_code == 200
    docs_b = res_b.json()["documents"]
    assert len(docs_b) == 1
    assert docs_b[0]["filename"] == "bob-notes.pdf"


def test_get_document_promotes_last_access_and_current_document(sidebar_clients):
    client_a, client_b = sidebar_clients
    _register(client_a, "alice@example.com")
    _register(client_b, "bob@example.com")

    doc1 = _upload(client_a, "first.pdf", "Page one text")
    time.sleep(0.02)
    doc2 = _upload(client_a, "second.pdf", "Page two text")

    # Initially doc2 is current.
    cur = client_a.get("/api/documents/current")
    assert cur.status_code == 200
    assert cur.json()["document_id"] == doc2["document_id"]

    # Opening doc1 updates last_access_at so reload restores doc1.
    time.sleep(0.02)
    opened = client_a.get(f"/api/documents/{doc1['document_id']}")
    assert opened.status_code == 200
    assert opened.headers.get("cache-control") == "no-store"
    assert opened.json()["filename"] == "first.pdf"
    assert opened.json()["pages"][0]["text"].strip() == "Page one text"

    cur_after = client_a.get("/api/documents/current")
    assert cur_after.status_code == 200
    assert cur_after.json()["document_id"] == doc1["document_id"]

    # List order also places doc1 first now.
    listed = client_a.get("/api/documents").json()["documents"]
    assert [d["document_id"] for d in listed] == [doc1["document_id"], doc2["document_id"]]

    # Foreign user and malformed IDs get 404.
    assert client_b.get(f"/api/documents/{doc1['document_id']}").status_code == 404
    assert client_a.get("/api/documents/not-a-valid-id!").status_code == 404
    assert client_a.get("/api/documents/000000000000").status_code == 404


def test_turns_roundtrip_retention_csrf_and_owner_isolation(sidebar_clients):
    client_a, client_b = sidebar_clients
    _register(client_a, "alice@example.com")
    _register(client_b, "bob@example.com")

    doc = _upload(client_a, "algebra.pdf", "Linear equations")
    doc_id = doc["document_id"]

    # Empty initially.
    initial = client_a.get(f"/api/documents/{doc_id}/turns")
    assert initial.status_code == 200
    assert initial.headers.get("cache-control") == "no-store"
    assert initial.json() == {"turns": []}

    # Save 22 exchanges -> retained ceiling is 40 messages (20 exchanges).
    for i in range(1, 23):
        saved = client_a.post(
            f"/api/documents/{doc_id}/turns",
            json={"question": f"Q{i}", "answer": f"A{i}"},
        )
        assert saved.status_code == 204
        assert saved.headers.get("cache-control") == "no-store"

    restored = client_a.get(f"/api/documents/{doc_id}/turns")
    assert restored.status_code == 200
    turns = restored.json()["turns"]
    assert len(turns) == 40
    assert turns[0] == {"role": "user", "content": "Q3"}
    assert turns[-1] == {"role": "assistant", "content": "A22"}

    # Blank payload rejected with 422.
    blank = client_a.post(
        f"/api/documents/{doc_id}/turns",
        json={"question": "   ", "answer": "Valid"},
    )
    assert blank.status_code == 422

    # Cross-origin POST rejected with 403.
    csrf = client_a.post(
        f"/api/documents/{doc_id}/turns",
        json={"question": "Cross", "answer": "Origin"},
        headers={"Origin": "https://evil.example"},
    )
    assert csrf.status_code == 403

    # Foreign user receives 404 for both GET and POST.
    assert client_b.get(f"/api/documents/{doc_id}/turns").status_code == 404
    assert (
        client_b.post(
            f"/api/documents/{doc_id}/turns",
            json={"question": "Steal", "answer": "Attempt"},
        ).status_code
        == 404
    )


def test_deleting_inactive_document_cascades_without_touching_active_session(sidebar_clients):
    client_a, _ = sidebar_clients
    user_a = _register(client_a, "alice@example.com")

    doc_a = _upload(client_a, "inactive.pdf", "Doc A")
    time.sleep(0.02)
    doc_b = _upload(client_a, "active.pdf", "Doc B")

    for doc_id, label in ((doc_a["document_id"], "A"), (doc_b["document_id"], "B")):
        assert (
            client_a.post(
                f"/api/documents/{doc_id}/turns",
                json={"question": f"Question {label}", "answer": f"Answer {label}"},
            ).status_code
            == 204
        )
        document_repository.save_memory(
            doc_id,
            f"Topics: {label}\nStruggles: None\nResolved: Basics\nNext: Quiz",
            3,
            user_id=user_a["id"],
        )

    # Delete inactive Doc A.
    deleted = client_a.delete(f"/api/documents/{doc_a['document_id']}")
    assert deleted.status_code == 204

    # Doc A, its turns, and its memory are gone.
    assert client_a.get(f"/api/documents/{doc_a['document_id']}").status_code == 404
    assert client_a.get(f"/api/documents/{doc_a['document_id']}/turns").status_code == 404
    assert client_a.get(f"/api/documents/{doc_a['document_id']}/memory").status_code == 404

    # Active Doc B, its turns, and its memory remain completely intact.
    remaining = client_a.get("/api/documents").json()["documents"]
    assert [d["document_id"] for d in remaining] == [doc_b["document_id"]]
    assert remaining[0]["has_memory"] is True
    assert remaining[0]["memory_turn_count"] == 3

    turns_b = client_a.get(f"/api/documents/{doc_b['document_id']}/turns").json()["turns"]
    assert turns_b == [
        {"role": "user", "content": "Question B"},
        {"role": "assistant", "content": "Answer B"},
    ]
    mem_b = document_repository.get_memory(doc_b["document_id"], user_id=user_a["id"])
    assert "Topics: B" in (mem_b["summary"] or "")
    assert mem_b["turn_count"] == 3
