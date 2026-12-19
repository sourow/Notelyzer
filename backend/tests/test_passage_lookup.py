"""Acceptance tests for the opt-in supporting-passage API."""
from functools import partial
from threading import Event

import pytest
from fastapi.testclient import TestClient

from app import app
from config import settings
from service import passage_service


RULE = "Multiply each term inside the brackets by the factor outside."
DOC_ID = "0123456789ab"


@pytest.fixture
def write_document(make_document, monkeypatch):
    monkeypatch.setattr(settings, "LOCAL_EVIDENCE_ENABLED", True)
    return partial(make_document, document_id=DOC_ID)


@pytest.fixture
def client(write_document):
    write_document([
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
    return client.post(f"/api/documents/{DOC_ID}/supporting-passage", json=payload)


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


def test_textless_scope_returns_no_text(write_document):
    write_document(["", "   "])
    client = TestClient(app)
    response = lookup(client, anchor_page=2)
    assert response.status_code == 200
    assert response.json() == {"status": "no_text", "passages": []}


def test_disabled_and_cross_origin_requests_are_rejected(client, monkeypatch):
    monkeypatch.setattr(settings, "LOCAL_EVIDENCE_ENABLED", False)
    assert lookup(client).status_code == 404
    monkeypatch.setattr(settings, "LOCAL_EVIDENCE_ENABLED", True)
    response = client.post(
        f"/api/documents/{DOC_ID}/supporting-passage",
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


@pytest.mark.parametrize("extra, status", [("", 200), ("x", 503)])
def test_extracted_text_limit_counts_utf8_bytes_across_pages(write_document, extra, status):
    # The two pages total exactly 2 MiB before the optional extra byte.
    write_document(["é" * (512 * 1024), "é" * (512 * 1024) + extra])
    response = lookup(TestClient(app), anchor_page=1)
    assert response.status_code == status
    assert response.json() == {
        "status": "unavailable" if extra else "no_match",
        "passages": [],
    }


@pytest.mark.parametrize("count, status", [(200, 200), (201, 503)])
def test_page_limit(write_document, count, status):
    write_document(["text"] * count)
    client = TestClient(app)
    response = lookup(client, anchor_page=200)
    assert response.status_code == status
    assert response.json()["status"] == ("no_match" if count == 200 else "unavailable")


def test_deadline_returns_unavailable(client, monkeypatch):
    def expired(_):
        raise TimeoutError
    monkeypatch.setattr(passage_service, "_check_deadline", expired)
    response = lookup(client)
    assert response.status_code == 503
    assert response.json()["status"] == "unavailable"


def test_search_scores_only_complete_words_at_window_edges(write_document):
    # The first window ends after "photo"; the next starts inside "sunflower".
    text = "data " * 55 + "sunflower " + "data " * 6 + "photochemistry matters."
    write_document([text, "Next page."])
    with TestClient(app) as client:
        for fragment in ("photo", "ower"):
            response = lookup(client, anchor_page=2, query=fragment)
            assert response.status_code == 200
            assert response.json() == {"status": "no_match", "passages": []}
        response = lookup(client, anchor_page=2, query="photochemistry")
        hit = response.json()["passages"][0]
        assert hit["quote"] == text[hit["start"]:hit["end"]]
        assert "photochemistry" in hit["quote"]


def test_window_edge_keeps_accent_with_its_word(write_document):
    text = "x " * 158 + "cafe\u0301 society"
    write_document([text, "Next page."])
    with TestClient(app) as client:
        assert lookup(client, query="cafe", anchor_page=2).json()["status"] == "no_match"
        hit = lookup(client, query="café", anchor_page=2).json()["passages"][0]
        assert "cafe\u0301" in hit["quote"]
        assert hit["quote"] == text[hit["start"]:hit["end"]]


def test_slow_read_returns_unavailable_while_read_is_pending(client, monkeypatch):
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
