"""Acceptance tests for the opt-in supporting-passage API."""
import json
from threading import Event

import pytest
from fastapi.testclient import TestClient

from app import app
from config import settings
from service import document_service, passage_service


RULE = "Multiply each term inside the brackets by the factor outside."


@pytest.fixture
def document_root(tmp_path, monkeypatch):
    root = tmp_path / "uploads"
    monkeypatch.setattr(document_service, "UPLOADS_ROOT", root)
    monkeypatch.setattr(settings, "LOCAL_EVIDENCE_ENABLED", True)
    return root


def write_document(root, pages, document_id="0123456789ab", page_count=None):
    folder = root / document_id
    folder.mkdir(parents=True)
    payload = {
        "filename": "study.pdf",
        "doc_type": "pdf",
        "page_count": len(pages) if page_count is None else page_count,
        "pages": [
            {"page": number, "text": text, "has_text": bool(text.strip())}
            for number, text in enumerate(pages, 1)
        ],
    }
    (folder / "pages.json").write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")


@pytest.fixture
def client(document_root):
    write_document(document_root, [
        "Introduction to arithmetic.",
        RULE,
        "Examples are presented without the rule.",
        "Group the terms inside brackets before division.",
        "",
        "Circle 3(x + 2) = 3x + 2 and ask why.",
    ])
    return TestClient(app)


def lookup(client, **overrides):
    payload = {"query": "factor outside brackets", "scope": "earlier_pages", "anchor_page": 6}
    payload.update(overrides)
    return client.post("/api/documents/0123456789ab/supporting-passage", json=payload)


def test_earlier_pages_returns_the_exact_rule_and_offsets(client):
    response = lookup(client)
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "found"
    assert len(body["passages"]) <= 2
    first = body["passages"][0]
    assert first == {"page": 2, "start": 0, "end": 61, "quote": RULE}


def test_open_document_and_optional_term_hint(client):
    query = "Where did we learn that?"
    assert lookup(client, query=query).json()["status"] == "no_match"
    response = lookup(client, query=query, scope="open_document", term_hint="factor outside")
    assert response.status_code == 200
    assert response.json()["passages"][0]["quote"] == RULE


def test_page_one_has_no_earlier_pages(client):
    response = lookup(client, anchor_page=1)
    assert response.status_code == 200
    assert response.json() == {"status": "no_match", "passages": []}


def test_unrelated_query_returns_no_match(client):
    response = lookup(client, query="photosynthesis chlorophyll")
    assert response.status_code == 200
    assert response.json() == {"status": "no_match", "passages": []}


def test_textless_scope_returns_no_text(document_root):
    write_document(document_root, ["", "   "])
    client = TestClient(app)
    response = lookup(client, anchor_page=2)
    assert response.status_code == 200
    assert response.json() == {"status": "no_text", "passages": []}


def test_disabled_and_cross_origin_requests_are_rejected(client, monkeypatch):
    monkeypatch.setattr(settings, "LOCAL_EVIDENCE_ENABLED", False)
    assert lookup(client).status_code == 404
    monkeypatch.setattr(settings, "LOCAL_EVIDENCE_ENABLED", True)
    response = client.post(
        "/api/documents/0123456789ab/supporting-passage",
        json={"query": "factor", "scope": "open_document", "anchor_page": 2},
        headers={"Origin": "https://elsewhere.example"},
    )
    assert response.status_code == 403


def test_missing_document_and_invalid_anchor(client):
    missing = client.post(
        "/api/documents/abcdefabcdef/supporting-passage",
        json={"query": "factor", "scope": "open_document", "anchor_page": 1},
    )
    assert missing.status_code == 404
    assert lookup(client, anchor_page=99).status_code == 422


@pytest.mark.parametrize("overrides", [
    {"query": "x" * 241},
    {"scope": "other_documents"},
    {"anchor_page": 0},
    {"term_hint": "one two three four five six"},
    {"unexpected": True},
])
def test_invalid_requests_return_422(client, overrides):
    assert lookup(client, **overrides).status_code == 422


def test_oversized_sidecar_and_page_count_return_unavailable(client, document_root):
    oversized = document_root / "0123456789ab" / "pages.json"
    payload = json.loads(oversized.read_text(encoding="utf-8"))
    payload["padding"] = "x" * (2 * 1024 * 1024)
    oversized.write_text(json.dumps(payload), encoding="utf-8")
    client = TestClient(app)
    response = lookup(client)
    assert response.status_code == 503
    assert response.json()["status"] == "unavailable"


def test_page_limit_returns_unavailable(document_root):
    write_document(document_root, ["text"] * 201)
    client = TestClient(app)
    response = lookup(client, anchor_page=200)
    assert response.status_code == 503
    assert response.json()["status"] == "unavailable"


def test_deadline_returns_unavailable(client, monkeypatch):
    def expired(_):
        raise TimeoutError
    monkeypatch.setattr(passage_service, "_check_deadline", expired)
    response = lookup(client)
    assert response.status_code == 503
    assert response.json()["status"] == "unavailable"


def test_search_scores_only_complete_words_at_window_edges(document_root):
    # The first window ends after "photo"; the next starts inside "sunflower".
    text = "data " * 55 + "sunflower " + "data " * 6 + "photochemistry matters."
    write_document(document_root, [text, "Next page."])
    with TestClient(app) as client:
        for fragment in ("photo", "ower"):
            response = lookup(client, anchor_page=2, query=fragment)
            assert response.status_code == 200
            assert response.json() == {"status": "no_match", "passages": []}
        response = lookup(client, anchor_page=2, query="photochemistry")
        hit = response.json()["passages"][0]
        assert hit["quote"] == text[hit["start"]:hit["end"]]
        assert "photochemistry" in hit["quote"]


def test_window_edge_keeps_accent_with_its_word(document_root):
    text = "x " * 158 + "cafe\u0301 society"
    write_document(document_root, [text, "Next page."])
    with TestClient(app) as client:
        assert lookup(client, query="cafe", anchor_page=2).json()["status"] == "no_match"
        hit = lookup(client, query="café", anchor_page=2).json()["passages"][0]
        assert "cafe\u0301" in hit["quote"]
        assert hit["quote"] == text[hit["start"]:hit["end"]]


def test_slow_sidecar_returns_unavailable_while_read_is_pending(client, monkeypatch):
    release = Event()
    read_finished = Event()
    load_document = passage_service.load_document

    def slow_read(*args, **kwargs):
        release.wait(timeout=2)
        try:
            return load_document(*args, **kwargs)
        finally:
            read_finished.set()

    monkeypatch.setattr(passage_service, "load_document", slow_read)
    monkeypatch.setattr(passage_service, "LOOKUP_SECONDS", 0.05)
    with client:
        try:
            response = lookup(client, anchor_page=1)
            assert response.status_code == 503
            assert response.json() == {"status": "unavailable", "passages": []}
            assert not read_finished.is_set()
        finally:
            release.set()
