"""API and SQLite ownership/cascade tests for /api/documents/{id}/memory."""
import pymupdf
import pytest
from fastapi.testclient import TestClient

from app import app
from config import settings
from service import db, memory_service

SUMMARY_1 = (
    "Topics: Osmosis (page 1)\n"
    "Struggles: Direction of water flow\n"
    "Resolved: None\n"
    "Next: Check solute concentration"
)
SUMMARY_2 = (
    "Topics: Osmosis (page 1)\n"
    "Struggles: None\n"
    "Resolved: Water flows toward higher solute concentration\n"
    "Next: None"
)


def _pdf_bytes(text="Osmosis moves water across a membrane."):
    with pymupdf.open() as document:
        document.new_page().insert_text((40, 40), text)
        return document.tobytes()


@pytest.fixture
def real_clients():
    app.dependency_overrides.clear()
    with TestClient(app) as client_a, TestClient(app) as client_b:
        yield client_a, client_b
    app.dependency_overrides.clear()


def _register_and_upload(client, email):
    reg = client.post(
        "/api/auth/register",
        json={"email": email, "password": "a-long-test-password"},
    )
    assert reg.status_code == 201
    up = client.post(
        "/api/documents/upload",
        files={"file": ("bio.pdf", _pdf_bytes(), "application/pdf")},
    )
    assert up.status_code == 200
    return up.json()["document_id"]


def test_memory_routes_require_flag_same_origin_and_owner(real_clients, monkeypatch):
    client_a, client_b = real_clients
    doc_id = _register_and_upload(client_a, "alice@example.com")
    _register_and_upload(client_b, "bob@example.com")
    url = f"/api/documents/{doc_id}/memory"
    payload = {"turns": [{"role": "user", "page": 1, "text": "Explain osmosis"}]}

    monkeypatch.setattr(settings, "LOCAL_MEMORY_ENABLED", False)
    assert client_a.get(url).status_code == 404
    assert client_a.post(url, json=payload).status_code == 404
    assert client_a.delete(url).status_code == 404

    monkeypatch.setattr(settings, "LOCAL_MEMORY_ENABLED", True)
    assert client_a.post(url, json=payload, headers={"Origin": "https://evil.example"}).status_code == 403

    called = []

    async def fail_if_called(*args, **kwargs):
        called.append(True)
        raise AssertionError("Ollama must not be called for a foreign document")

    monkeypatch.setattr(memory_service, "summarize", fail_if_called)
    assert client_b.get(url).status_code == 404
    assert client_b.post(url, json=payload).status_code == 404
    assert client_b.delete(url).status_code == 404
    assert not called


def test_memory_roundtrip_noop_delete_and_document_cascade(real_clients, monkeypatch):
    client_a, _ = real_clients
    doc_id = _register_and_upload(client_a, "student@example.com")
    monkeypatch.setattr(settings, "LOCAL_MEMORY_ENABLED", True)
    url = f"/api/documents/{doc_id}/memory"

    empty = client_a.get(url)
    assert empty.status_code == 200
    assert empty.headers["cache-control"] == "no-store"
    assert empty.json() == {"summary": None, "turn_count": 0, "updated_at": None}

    replies = iter([SUMMARY_1, "NO_UPDATE", None, SUMMARY_2])

    async def fake_summarize(label, prior, turns):
        return next(replies)

    monkeypatch.setattr(memory_service, "summarize", fake_summarize)
    turns = [
        {"role": "user", "page": 1, "text": "Why does water move?"},
        {"role": "assistant", "page": 1, "text": "It follows solute concentration."},
    ]

    first = client_a.post(url, json={"turns": turns})
    assert first.status_code == 200
    assert first.headers.get("x-memory-status") == "saved"
    assert first.json()["summary"] == SUMMARY_1
    assert first.json()["turn_count"] == 2
    assert first.json()["updated_at"] is not None

    # NO_UPDATE and None preserve prior summary and turn_count.
    noop = client_a.post(url, json={"turns": [{"role": "user", "page": 1, "text": "Thanks!"}]})
    assert noop.status_code == 200
    assert noop.headers.get("x-memory-status") == "no_update"
    assert noop.json()["summary"] == SUMMARY_1
    assert noop.json()["turn_count"] == 2

    unavailable = client_a.post(url, json={"turns": turns})
    assert unavailable.status_code == 200
    assert unavailable.headers.get("x-memory-status") == "skipped"
    assert unavailable.json()["summary"] == SUMMARY_1

    second = client_a.post(url, json={"turns": turns})
    assert second.status_code == 200
    assert second.headers.get("x-memory-status") == "saved"
    assert second.json()["summary"] == SUMMARY_2
    assert second.json()["turn_count"] == 4

    assert client_a.get(url).json()["summary"] == SUMMARY_2
    assert client_a.delete(url).status_code == 204
    assert client_a.get(url).json() == {"summary": None, "turn_count": 0, "updated_at": None}

    # Re-save memory and confirm deleting parent document cascades document_memory.
    async def save_again(label, prior, turns):
        return SUMMARY_2

    monkeypatch.setattr(memory_service, "summarize", save_again)
    assert client_a.post(url, json={"turns": turns}).json()["summary"] == SUMMARY_2
    assert client_a.delete(f"/api/documents/{doc_id}").status_code == 204
    with db.transaction() as connection:
        row = connection.execute(
            "SELECT * FROM document_memory WHERE document_id=?", (doc_id,)
        ).fetchone()
    assert row is None
