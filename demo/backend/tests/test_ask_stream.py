"""Tests for POST /api/tutor/ask streaming (Task 3)."""
from __future__ import annotations

import json
from pathlib import Path

import httpx
import openai
import pytest
from fastapi.testclient import TestClient

import app
from service import ai_service
from service import document_service
from config import settings


def _sse_events(body: str) -> list[dict]:
    events = []
    for line in body.splitlines():
        if line.startswith("data: "):
            events.append(json.loads(line[len("data: ") :]))
    return events


def _make_doc(monkeypatch, tmp_path: Path, doc_id: str, pages: list[dict]) -> str:
    """Craft pages.json into a temp upload dir and monkeypatch UPLOADS_ROOT."""
    root = tmp_path / "uploads"
    folder = root / doc_id
    folder.mkdir(parents=True)
    payload = {
        "filename": f"{doc_id}.pdf",
        "doc_type": "pdf",
        "page_count": len(pages),
        "pages": pages,
    }
    (folder / "pages.json").write_text(json.dumps(payload), encoding="utf-8")
    monkeypatch.setattr(document_service, "UPLOADS_ROOT", root)
    return doc_id


def _monkeypatch_fallback(monkeypatch, events):
    def fake_stream(messages):
        for ev in events:
            yield ev

    monkeypatch.setattr(ai_service, "stream_with_fallback", fake_stream)


def test_ask_stream_returns_sse_deltas_and_done(monkeypatch, tmp_path):
    doc_id = _make_doc(
        monkeypatch,
        tmp_path,
        "000000000000",
        [{"page": 1, "text": "Hello world", "has_text": True}],
    )
    events = [
        {"type": "delta", "text": "Hello "},
        {"type": "delta", "text": "world"},
        {"type": "done", "usage": {"input": 10, "output": 5}},
    ]
    _monkeypatch_fallback(monkeypatch, events)

    client = TestClient(app.app)
    r = client.post(
        "/api/tutor/ask",
        json={"document_id": doc_id, "page": 1, "question": "q"},
    )
    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith("text/event-stream")
    evs = _sse_events(r.text)
    types = [e["type"] for e in evs]
    assert types == ["delta", "delta", "done"]
    assert evs[0]["text"] == "Hello "
    assert evs[1]["text"] == "world"
    assert evs[2]["usage"] == {"input": 10, "output": 5}


def test_unknown_document_id_returns_404(monkeypatch, tmp_path):
    _make_doc(
        monkeypatch,
        tmp_path,
        "000000000000",
        [{"page": 1, "text": "x", "has_text": True}],
    )
    _monkeypatch_fallback(monkeypatch, [])
    client = TestClient(app.app)
    r = client.post(
        "/api/tutor/ask",
        json={"document_id": "not-a-valid-id", "page": 1, "question": "q"},
    )
    assert r.status_code == 404, r.text


def test_no_text_page_streams_with_hint(monkeypatch, tmp_path):
    captured = {}

    def fake_stream(messages):
        captured["messages"] = messages
        yield {"type": "delta", "text": "ans"}
        yield {"type": "done", "usage": {"input": 1, "output": 1}}

    monkeypatch.setattr(ai_service, "stream_with_fallback", fake_stream)

    doc_id = _make_doc(
        monkeypatch,
        tmp_path,
        "abcdef012345",
        [{"page": 1, "text": "", "has_text": False}],
    )

    client = TestClient(app.app)
    r = client.post(
        "/api/tutor/ask",
        json={"document_id": doc_id, "page": 1, "question": "q"},
    )
    assert r.status_code == 200, r.text
    evs = _sse_events(r.text)
    assert any(e["type"] == "done" for e in evs)
    user_msg = next(m for m in captured["messages"] if m["role"] == "user")
    hint = "(no extractable text on this page - it may be scanned)"
    assert hint in user_msg["content"]


def test_provider_failure_emits_error_event(monkeypatch, tmp_path):
    _make_doc(
        monkeypatch,
        tmp_path,
        "000000000000",
        [{"page": 1, "text": "x", "has_text": True}],
    )

    def fake_stream(messages):
        raise RuntimeError("provider down")

    monkeypatch.setattr(ai_service, "stream_with_fallback", fake_stream)

    client = TestClient(app.app)
    r = client.post(
        "/api/tutor/ask",
        json={"document_id": "000000000000", "page": 1, "question": "q"},
    )
    assert r.status_code == 200, r.text
    evs = _sse_events(r.text)
    assert any(e["type"] == "error" for e in evs)


def test_fallback_model_succeeds(monkeypatch):
    """Pin the retry: real stream_with_fallback retries on FAST_MODEL_FALLBACK."""
    monkeypatch.setattr(settings, "FAST_MODEL", "fast-model")
    monkeypatch.setattr(settings, "FAST_MODEL_FALLBACK", "fallback-model")
    calls: list[str] = []

    def fake_completion(messages, model):
        calls.append(model)
        if model == settings.FAST_MODEL:
            raise _api_error("primary provider down")
        yield {"type": "delta", "text": "fallback answer"}
        yield {"type": "done", "usage": {"input": 3, "output": 2}}

    monkeypatch.setattr(ai_service, "stream_completion", fake_completion)

    events = list(ai_service.stream_with_fallback([{"role": "user", "content": "q"}]))
    assert calls == ["fast-model", "fallback-model"]
    assert events == [
        {"type": "delta", "text": "fallback answer"},
        {"type": "done", "usage": {"input": 3, "output": 2}},
    ]


def _api_error(msg: str) -> openai.APIError:
    return openai.APIError(
        msg,
        request=httpx.Request("POST", "https://api.openai.com/v1/chat/completions"),
        body=None,
    )


def test_stream_completion_usage_chunk_empty_choices(monkeypatch):
    """Final chunk with choices == [] (carries usage) must stream cleanly to done."""
    class _Delta:
        def __init__(self, content: str):
            self.content = content

    class _Choice:
        def __init__(self, delta):
            self.delta = delta

    class _Usage:
        def __init__(self, prompt: int, completion: int):
            self.prompt_tokens = prompt
            self.completion_tokens = completion

    class _Chunk:
        def __init__(self, choices, usage=None):
            self.choices = choices
            self.usage = usage

    chunks = [
        _Chunk([_Choice(_Delta("Hello "))]),
        _Chunk([], usage=_Usage(10, 5)),  # usage chunk, empty choices -> no IndexError
    ]

    class _Completions:
        def create(self, model, messages, stream, extra_body):
            return iter(chunks)

    class _Chat:
        def __init__(self):
            self.completions = _Completions()

    class _Client:
        def __init__(self):
            self.chat = _Chat()

    monkeypatch.setattr(ai_service, "_get_client", lambda: _Client())

    events = list(ai_service.stream_completion(
        [{"role": "user", "content": "q"}], "model"))
    assert events == [
        {"type": "delta", "text": "Hello "},
        {"type": "done", "usage": {"input": 10, "output": 5}},
    ]


def test_primary_midstream_failure_no_duplication(monkeypatch, tmp_path):
    """Primary dies mid-stream: client keeps exactly the 2 deltas, then the
    SSE error event; NO fallback attempt; no history entry for this ask."""
    doc_id = _make_doc(
        monkeypatch,
        tmp_path,
        "000000000002",
        [{"page": 1, "text": "Hello world", "has_text": True}],
    )
    monkeypatch.setattr(settings, "FAST_MODEL", "fast-model")
    monkeypatch.setattr(settings, "FAST_MODEL_FALLBACK", "fallback-model")

    calls: list[str] = []

    def fake_completion(messages, model):
        calls.append(model)
        if model == settings.FAST_MODEL:
            yield {"type": "delta", "text": "partial "}
            yield {"type": "delta", "text": "prefix "}
            raise _api_error("primary died mid-stream")
        pytest.fail("fallback must not be attempted after mid-stream failure")

    monkeypatch.setattr(ai_service, "stream_completion", fake_completion)

    client = TestClient(app.app)
    r = client.post(
        "/api/tutor/ask",
        json={"document_id": doc_id, "page": 1, "question": "q"},
    )
    assert r.status_code == 200, r.text
    evs = _sse_events(r.text)
    assert [e["type"] for e in evs] == ["delta", "delta", "error"]
    assert [e["text"] for e in evs if e["type"] == "delta"] == [
        "partial ",
        "prefix ",
    ]
    assert calls == ["fast-model"], calls  # no fallback attempt

    from controller import tutor_controller as _tc

    assert doc_id not in _tc._HISTORY, _tc._HISTORY.get(doc_id)  # no history entry


def test_stream_with_fallback_yields_first_delta_live(monkeypatch):
    """stream_with_fallback yields its first delta before the underlying
    stream_completion generator is exhausted (live streaming, not buffered)."""
    monkeypatch.setattr(settings, "FAST_MODEL", "fast-model")
    monkeypatch.setattr(settings, "FAST_MODEL_FALLBACK", "fallback-model")

    source_exhausted = False

    def fake_completion(messages, model):
        nonlocal source_exhausted
        try:
            yield {"type": "delta", "text": "delta-one"}
            yield {"type": "done", "usage": {"input": 1, "output": 0}}
        finally:
            source_exhausted = True

    monkeypatch.setattr(ai_service, "stream_completion", fake_completion)

    gen = ai_service.stream_with_fallback([{"role": "user", "content": "q"}])
    first = next(gen)
    assert first == {"type": "delta", "text": "delta-one"}
    assert not source_exhausted  # first delta pulled before source completion
    rest = list(gen)
    assert rest == [{"type": "done", "usage": {"input": 1, "output": 0}}]
    assert source_exhausted


def _raise_stream(exc):
    def fake_stream(messages):
        raise exc
        yield  # pragma: no cover - keeps fake_stream a generator

    return fake_stream


def test_provider_403_error_message_is_client_safe(monkeypatch, tmp_path):
    """A 403 key-limit failure must surface a short client-safe message in
    the SSE error event: no key-management URL, no key id, no raw provider
    body (the owner saw the leak in the chatbox on 2026-11-20). Full detail
    stays in server logs only."""
    doc_id = _make_doc(
        monkeypatch,
        tmp_path,
        "000000000003",
        [{"page": 1, "text": "x", "has_text": True}],
    )
    leaky = (
        "Error code: 403 - Key limit exceeded (total limit). Manage it using "
        "https://openrouter.ai/workspaces/default/keys/"
        "7606bd3674c75eaf481043e2ab57bd3448e1bd17a223cc5d86a35e5a531ed3e1 "
        "$0.00 of $0.00 used; does not reset."
    )
    exc = openai.PermissionDeniedError(
        leaky,
        response=httpx.Response(
            403,
            request=httpx.Request("POST", "https://openrouter.ai/api/v1/chat/completions"),
        ),
        body=None,
    )
    monkeypatch.setattr(ai_service, "stream_with_fallback", _raise_stream(exc))

    client = TestClient(app.app)
    r = client.post(
        "/api/tutor/ask",
        json={"document_id": doc_id, "page": 1, "question": "q"},
    )
    assert r.status_code == 200, r.text
    evs = _sse_events(r.text)
    assert [e["type"] for e in evs] == ["error"]
    message = evs[0]["message"]
    assert "openrouter.ai" not in message
    assert "7606bd" not in message
    assert "Key limit exceeded" not in message
    assert message == (
        "AI request rejected - check the OpenRouter API key and its credit limit."
    )


def test_unexpected_error_message_is_generic(monkeypatch, tmp_path):
    """Non-provider exceptions must never leak internal details either."""
    doc_id = _make_doc(
        monkeypatch,
        tmp_path,
        "000000000004",
        [{"page": 1, "text": "x", "has_text": True}],
    )
    monkeypatch.setattr(
        ai_service,
        "stream_with_fallback",
        _raise_stream(Exception("secret internal path C:\\Users\\x\\key.pem")),
    )
    client = TestClient(app.app)
    r = client.post(
        "/api/tutor/ask",
        json={"document_id": doc_id, "page": 1, "question": "q"},
    )
    assert r.status_code == 200, r.text
    evs = _sse_events(r.text)
    assert [e["type"] for e in evs] == ["error"]
    message = evs[0]["message"]
    assert "secret" not in message
    assert "key.pem" not in message
    assert message == "Unexpected server error - try again."
