"""Exercise the root term endpoint with Ollama's native chat response shape."""
import asyncio
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app import app
from service import term_helper


client = TestClient(app)
url = "/api/tutor/term-hint"


def answer(content, reason="stop"):
    return {"done": True, "done_reason": reason, "message": {"role": "assistant", "content": content}}


@pytest.fixture
def ollama(monkeypatch):
    monkeypatch.setattr(term_helper.settings, "LOCAL_TERM_HELPER_ENABLED", True)
    monkeypatch.setattr(term_helper.settings, "OLLAMA_BASE_URL", "http://127.0.0.1:11434")
    monkeypatch.setattr(term_helper.settings, "OLLAMA_MODEL", "study-evidence:latest")
    requests = []
    replies = []
    def respond(request):
        requests.append(request)
        reply = replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return httpx.Response(200, json=reply)

    async_client = httpx.AsyncClient
    monkeypatch.setattr(term_helper.httpx, "AsyncClient", lambda **kwargs: async_client(
        **kwargs, transport=httpx.MockTransport(respond)
    ))
    return requests, replies


def test_hint_matches_the_training_contract(ollama):
    requests, replies = ollama
    start = "It is called condensation. " + "x" * 287 + " "
    assert len(start) == 315
    replies.extend([answer("condensation"), answer("evaporation")])
    transcript = start + "evaporation follows."
    assert client.post(url, json={"transcript": transcript}).json() == {"term": "condensation"}
    req = requests[0]
    assert str(req.url) == "http://127.0.0.1:11434/api/chat"
    data = json.loads(req.content)
    assert data["model"] == "study-evidence:latest"
    assert data["options"] == {"temperature": 0, "seed": 42, "num_predict": 32}
    assert data["stream"] is False
    assert data["messages"][1] == {"role": "user", "content": start.rstrip()}
    assert client.post(url, json={"transcript": transcript}).json() == {"term": None}


@pytest.mark.parametrize("reply", [
    answer(""), answer("condensation", "length"), answer("condense"), answer("Condensation"),
    answer("We describe this named concept as"), {"done": False}, [], httpx.ConnectError("offline"),
])
def test_unusable_completions_are_optional(ollama, reply):
    ollama[1].append(reply)
    res = client.post(url, json={"transcript": "We describe this named concept as condensation."})
    assert res.status_code == 200 and res.json() == {"term": None}


def test_disabled_cross_origin_and_nonlocal_calls_do_not_forward_text(ollama, monkeypatch):
    body = {"transcript": "The term is melting."}
    monkeypatch.setattr(term_helper.settings, "LOCAL_TERM_HELPER_ENABLED", False)
    assert client.post(url, json=body).status_code == 404
    monkeypatch.setattr(term_helper.settings, "LOCAL_TERM_HELPER_ENABLED", True)
    assert client.post(url, json=body, headers={"Origin": "https://elsewhere.example"}).status_code == 403
    monkeypatch.setattr(term_helper.settings, "OLLAMA_BASE_URL", "https://example.org")
    assert client.post(url, json=body).json() == {"term": None}
    assert not ollama[0]


def test_busy_request_skips_and_timeout_releases_slot(monkeypatch):
    async def scenario():
        started = asyncio.Event()
        cancelled = asyncio.Event()

        async def slow(messages):
            started.set()
            try:
                await asyncio.Event().wait()
            finally:
                cancelled.set()

        monkeypatch.setattr(term_helper, "_completion", slow)
        monkeypatch.setattr(term_helper, "_DEADLINE_SECONDS", 0.1)
        first = asyncio.create_task(term_helper.extract_term("The term is energy."))
        await asyncio.wait_for(started.wait(), timeout=1)
        assert await term_helper.extract_term("Another question.") is None
        assert not first.done()
        assert await asyncio.wait_for(first, timeout=1) is None
        assert cancelled.is_set()

        async def fast(messages):
            return "energy"
        monkeypatch.setattr(term_helper, "_completion", fast)
        assert await term_helper.extract_term("The term is energy.") == "energy"

    asyncio.run(scenario())
