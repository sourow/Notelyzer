import httpx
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
