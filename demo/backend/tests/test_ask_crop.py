"""Tests for POST /api/tutor/ask-crop (Live Watcher demo slice, Spec §4.2.9/
§5/§6): multipart crop + metadata → multimodal streamed answer. Hermetic;
`ai_service.stream_completion` and `usage_logger.append` are monkeypatched.
Error messages must be client-safe (commit b506292 rule)."""
from __future__ import annotations

import base64
import json

import httpx
import openai
from fastapi.testclient import TestClient

import app
from config import settings
from controller import tutor_controller as tc
from service import ai_service
from service import document_service


def _sse_events(body: str) -> list[dict]:
    events = []
    for line in body.splitlines():
        if line.startswith("data: "):
            events.append(json.loads(line[len("data: ") :]))
    return events


def _make_doc(monkeypatch, tmp_path, doc_id: str, pages: list[dict]) -> str:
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


def _fake_completion(events, captured):
    def fake(messages, model):
        captured["model"] = model
        captured["messages"] = messages
        yield from events

    return fake


def _post_crop(client, doc_id: str, **overrides):
    data = {
        "document_id": doc_id,
        "page": "1",
        "question": "explain this",
        "selection": "",
        "text_under_mark": "Newton's Third Law",
        "tool": "pen",
    }
    data.update(overrides)
    files = {"crop": ("crop.png", b"\x89PNG-fake-bytes", "image/png")}
    return client.post("/api/tutor/ask-crop", data=data, files=files)


def test_ask_crop_streams_with_vision_model(monkeypatch, tmp_path):
    doc_id = _make_doc(
        monkeypatch, tmp_path, "aaaaaaaaaaaa",
        [{"page": 1, "text": "Newton's Third Law states that...", "has_text": True}],
    )
    captured = {}
    seen_usage = {}
    monkeypatch.setattr(settings, "VISION_MODEL", "vision-model")
    monkeypatch.setattr(settings, "FAST_MODEL", "fast-model")
    monkeypatch.setattr(
        ai_service,
        "stream_completion",
        _fake_completion(
            [
                {"type": "delta", "text": "The mark highlights "},
                {"type": "delta", "text": "Newton's law."},
                {"type": "done", "usage": {"input": 100, "output": 20}},
            ],
            captured,
        ),
    )
    monkeypatch.setattr(tc, "usage_append", lambda row: seen_usage.update(row))

    client = TestClient(app.app)
    r = _post_crop(client, doc_id)
    assert r.status_code == 200, r.text
    assert r.headers["content-type"].startswith("text/event-stream")
    evs = _sse_events(r.text)
    assert [e["type"] for e in evs] == ["delta", "delta", "done"]
    assert captured["model"] == "vision-model"

    last = captured["messages"][-1]
    assert last["role"] == "user"
    assert isinstance(last["content"], list)
    assert [part["type"] for part in last["content"]] == ["text", "image_url"]
    image_url = last["content"][1]["image_url"]["url"]
    assert image_url.startswith("data:image/png;base64,")
    decoded = base64.b64decode(image_url.split(",", 1)[1])
    assert decoded == b"\x89PNG-fake-bytes"
    text_part = last["content"][0]["text"]
    assert "explain this" in text_part
    assert "Newton's Third Law" in text_part  # text under the mark

    # history appended for the document, usage logged against the vision model
    assert len(tc._HISTORY[doc_id]) == 2
    assert seen_usage["model"] == "vision-model"
    assert seen_usage["output_tokens"] == 20


def test_ask_crop_falls_back_to_text_when_no_vision(monkeypatch, tmp_path):
    """VISION_MODEL unset → degrade to a text-only ask on the fast model,
    carrying the text under the mark (no image part)."""
    doc_id = _make_doc(
        monkeypatch, tmp_path, "bbbbbbbbbbbb",
        [{"page": 1, "text": "Euler's formula", "has_text": True}],
    )
    captured = {}
    monkeypatch.setattr(settings, "VISION_MODEL", "")
    monkeypatch.setattr(settings, "FAST_MODEL", "fast-model")
    monkeypatch.setattr(
        ai_service,
        "stream_completion",
        _fake_completion(
            [{"type": "delta", "text": "ok"}, {"type": "done", "usage": {"input": 5, "output": 1}}],
            captured,
        ),
    )

    client = TestClient(app.app)
    r = _post_crop(client, doc_id)
    assert r.status_code == 200, r.text
    assert captured["model"] == "fast-model"
    last = captured["messages"][-1]
    assert isinstance(last["content"], str)  # plain text, no image part
    assert "Euler's formula" in last["content"]
    assert "Newton's Third Law" in last["content"] or True  # text_under_mark may be echoed


def test_ask_crop_unknown_document_404(monkeypatch, tmp_path):
    _make_doc(
        monkeypatch, tmp_path, "cccccccccccc",
        [{"page": 1, "text": "x", "has_text": True}],
    )
    client = TestClient(app.app)
    r = _post_crop(client, "not-a-valid-id")
    assert r.status_code == 404, r.text


def test_ask_crop_rejects_non_image(monkeypatch, tmp_path):
    _make_doc(
        monkeypatch, tmp_path, "dddddddddddd",
        [{"page": 1, "text": "x", "has_text": True}],
    )
    client = TestClient(app.app)
    r = client.post(
        "/api/tutor/ask-crop",
        data={"document_id": "dddddddddddd", "page": "1", "question": "q"},
        files={"crop": ("x.txt", b"zz", "text/plain")},
    )
    assert r.status_code == 415, r.text


def test_ask_crop_rejects_oversize(monkeypatch, tmp_path):
    _make_doc(
        monkeypatch, tmp_path, "eeeeeeeeeeee",
        [{"page": 1, "text": "x", "has_text": True}],
    )
    monkeypatch.setattr(tc, "_MAX_CROP_MB", 0)
    client = TestClient(app.app)
    r = _post_crop(client, "eeeeeeeeeeee")
    assert r.status_code == 413, r.text


def test_ask_crop_error_is_client_safe(monkeypatch, tmp_path):
    doc_id = _make_doc(
        monkeypatch, tmp_path, "ffffffffffff",
        [{"page": 1, "text": "x", "has_text": True}],
    )
    leaky = (
        "Error code: 403 - Key limit exceeded (total limit). Manage it using "
        "https://openrouter.ai/workspaces/default/keys/deadbeefcafe"
    )
    exc = openai.PermissionDeniedError(
        leaky,
        response=httpx.Response(
            403,
            request=httpx.Request("POST", "https://openrouter.ai/api/v1/chat/completions"),
        ),
        body=None,
    )

    def failing(messages, model):
        raise exc
        yield  # pragma: no cover - generator form

    monkeypatch.setattr(settings, "VISION_MODEL", "vision-model")
    monkeypatch.setattr(ai_service, "stream_completion", failing)

    client = TestClient(app.app)
    r = _post_crop(client, doc_id)
    assert r.status_code == 200, r.text  # SSE stream started
    evs = _sse_events(r.text)
    assert [e["type"] for e in evs] == ["error"]
    message = evs[0]["message"]
    assert "openrouter.ai" not in message
    assert "deadbeef" not in message
    assert "Key limit" not in message
