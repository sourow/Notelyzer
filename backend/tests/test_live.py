import httpx
import pytest
from fastapi.testclient import TestClient

from app import app
from controller import voice_controller

client = TestClient(app)


def test_single_use_live_token(monkeypatch):
    monkeypatch.setattr(voice_controller.settings, "GEMINI_API_KEY", "server-only")

    def issue(url, *, headers, json, timeout):
        assert url.endswith("/v1beta/auth_tokens")
        assert headers["x-goog-api-key"] == "server-only"
        assert json["uses"] == 1
        setup = json["bidiGenerateContentSetup"]
        assert setup["model"] == "models/gemini-3.8-live"
        assert setup["generationConfig"]["responseModalities"] == ["AUDIO"]
        assert "inputAudioTranscription" in setup
        assert "outputAudioTranscription" in setup
        return httpx.Response(200, request=httpx.Request("POST", url), json={"name": "auth_tokens/demo"})

    monkeypatch.setattr(httpx, "post", issue)
    res = client.post("/api/voice/live-token")
    assert res.status_code == 200
    assert res.headers["cache-control"] == "no-store"
    assert res.json() == {"token": "auth_tokens/demo", "model": "models/gemini-3.8-live"}


def test_live_token_failures(monkeypatch):
    monkeypatch.setattr(voice_controller.settings, "GEMINI_API_KEY", "")
    assert client.post("/api/voice/live-token").status_code == 503
    monkeypatch.setattr(voice_controller.settings, "GEMINI_API_KEY", "server-only")
    def unavailable(*args, **kwargs):
        raise httpx.ConnectError("internal provider detail")
    monkeypatch.setattr(httpx, "post", unavailable)
    res = client.post("/api/voice/live-token")
    assert res.status_code == 502
    assert "internal provider detail" not in res.text
    assert client.post("/api/voice/live-token", headers={"Sec-Fetch-Site": "cross-site"}).status_code == 403


@pytest.mark.parametrize("enabled, requested, helper", [
    (False, True, True),
    (True, False, True),
    (True, True, False),
    (True, True, True),
])
def test_document_tool_requires_server_and_browser_opt_in(monkeypatch, enabled, requested, helper):
    settings = voice_controller.settings
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "server-only")
    monkeypatch.setattr(settings, "LOCAL_EVIDENCE_ENABLED", enabled)
    monkeypatch.setattr(settings, "LOCAL_TERM_HELPER_ENABLED", helper)
    monkeypatch.setattr(settings, "LOCAL_MEMORY_ENABLED", False)
    payloads = []

    def issue(url, *, headers, json, timeout):
        payloads.append(json)
        return httpx.Response(200, request=httpx.Request("POST", url), json={"name": "auth_tokens/test"})

    monkeypatch.setattr(httpx, "post", issue)
    params = {"document_evidence": "1"} if requested else {}
    response = client.post("/api/voice/live-token", params=params)
    assert response.status_code == 200
    expected = {"token": "auth_tokens/test", "model": "models/gemini-3.8-live"}
    setup = payloads[0]["bidiGenerateContentSetup"]
    if enabled and requested:
        expected.update(document_evidence=True, term_helper=helper)
        tool, = setup["tools"][0]["functionDeclarations"]
        assert tool["name"] == "find_supporting_passage"
        assert set(tool["parameters"]["required"]) == {"query", "scope", "context_ref"}
        assert set(tool["parameters"]["properties"]) == {"query", "scope", "context_ref"}
    else:
        assert "tools" not in setup
    assert response.json() == expected


def test_cross_origin_evidence_request_cannot_mint_token(monkeypatch):
    monkeypatch.setattr(voice_controller.settings, "GEMINI_API_KEY", "server-only")
    monkeypatch.setattr(voice_controller.settings, "LOCAL_EVIDENCE_ENABLED", True)
    response = client.post("/api/voice/live-token?document_evidence=1",
                           headers={"Origin": "https://other.example", "Sec-Fetch-Site": "same-site"})
    assert response.status_code == 403


def test_live_token_advertises_local_memory_when_enabled(monkeypatch):
    settings = voice_controller.settings
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "server-only")
    monkeypatch.setattr(settings, "LOCAL_EVIDENCE_ENABLED", False)
    monkeypatch.setattr(settings, "LOCAL_MEMORY_ENABLED", True)
    monkeypatch.setattr(settings, "MEMORY_UPDATE_EVERY_TURNS", 5)
    monkeypatch.setattr(
        httpx,
        "post",
        lambda url, **kwargs: httpx.Response(
            200, request=httpx.Request("POST", url), json={"name": "auth_tokens/mem"}
        ),
    )
    response = client.post("/api/voice/live-token?document_evidence=1")
    assert response.status_code == 200
    assert response.json() == {
        "token": "auth_tokens/mem",
        "model": "models/gemini-3.8-live",
        "memory_enabled": True,
        "memory_update_every_turns": 5,
    }


def test_live_token_declares_whiteboard_tool_when_opted_in_and_enforces_origin(monkeypatch):
    settings = voice_controller.settings
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "server-only")
    monkeypatch.setattr(settings, "LOCAL_EVIDENCE_ENABLED", True)
    monkeypatch.setattr(settings, "LOCAL_TERM_HELPER_ENABLED", False)
    monkeypatch.setattr(settings, "LOCAL_MEMORY_ENABLED", False)

    # Cross-origin whiteboard_live token minting must be blocked with 403.
    blocked = client.post(
        "/api/voice/live-token?whiteboard_live=1",
        headers={"Origin": "https://other.example", "Sec-Fetch-Site": "same-site"},
    )
    assert blocked.status_code == 403

    payloads = []

    def issue(url, *, headers, json, timeout):
        payloads.append(json)
        return httpx.Response(200, request=httpx.Request("POST", url), json={"name": "auth_tokens/wb"})

    monkeypatch.setattr(httpx, "post", issue)
    response = client.post("/api/voice/live-token?document_evidence=1&whiteboard_live=1")
    assert response.status_code == 200
    assert response.json() == {
        "token": "auth_tokens/wb",
        "model": "models/gemini-3.8-live",
        "document_evidence": True,
        "term_helper": False,
        "whiteboard_live": True,
    }
    decls = payloads[0]["bidiGenerateContentSetup"]["tools"][0]["functionDeclarations"]
    names = [d["name"] for d in decls]
    assert names == ["find_supporting_passage", "update_whiteboard"]
    wb_tool = decls[1]
    assert set(wb_tool["parameters"]["required"]) == {"mode", "instruction"}
    assert set(wb_tool["parameters"]["properties"]["mode"]["enum"]) == {"edit_current", "new_page"}
