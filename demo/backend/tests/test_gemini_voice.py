"""Gemini TTS (Google origin source) — the separate-key voice path.
`GEMINI_API_KEY` + `TTS_PROVIDER=gemini` route /api/voice/speak straight to
Google's Interactions API (gemini-3.8-flash-lite-tts), bypassing OpenRouter.
Hermetic: `gemini_voice._post` is monkeypatched. Error messages must be
client-safe (commit b506292 rule)."""
from __future__ import annotations

import base64
import json

from fastapi.testclient import TestClient

import app
from config import settings
from service import gemini_voice


class _FakeResponse:
    def __init__(self, status_code=200, json_data=None, text=""):
        self.status_code = status_code
        self._json = json_data or {}
        self.text = text or json.dumps(self._json)

    def json(self):
        return self._json


def _audio_response(wav: bytes) -> _FakeResponse:
    payload = {
        "steps": [
            {
                "type": "model_output",
                "content": [{"type": "audio", "data": base64.b64encode(wav).decode("ascii")}],
            }
        ]
    }
    return _FakeResponse(json_data=payload)


def test_gemini_speak_returns_wav(monkeypatch):
    captured = {}

    def fake_post(url, **kwargs):
        captured["url"] = url
        captured["headers"] = kwargs.get("headers")
        captured["json"] = kwargs.get("json")
        return _audio_response(b"RIFF-fake-wav-bytes")

    monkeypatch.setattr(gemini_voice, "_post", fake_post)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-gemini-key")
    monkeypatch.setattr(settings, "GEMINI_TTS_MODEL", "gemini-3.8-flash-lite-tts")
    monkeypatch.setattr(settings, "GEMINI_TTS_VOICE", "Kore")

    audio = gemini_voice.speak("hello class")
    assert audio == b"RIFF-fake-wav-bytes"
    assert captured["url"].endswith("/v1beta/interactions")
    # The SEPARATE Gemini key goes to Google, not the OpenRouter key:
    assert captured["headers"]["x-goog-api-key"] == "test-gemini-key"
    assert "Authorization" not in captured["headers"]
    body = captured["json"]
    assert body["model"] == "gemini-3.8-flash-lite-tts"
    assert body["response_format"] == {"type": "audio"}
    assert body["generation_config"]["speech_config"] == [{"voice": "Kore"}]
    assert body["input"][0]["content"][0]["text"] == "hello class"


def test_gemini_speak_error_is_client_safe(monkeypatch):
    leaky = {
        "error": {
            "message": (
                "API key not valid. Pass a valid API key. Fix at "
                "https://aistudio.google.com/apikey?key=AIzaSySECRET123"
            )
        }
    }
    monkeypatch.setattr(
        gemini_voice,
        "_post",
        lambda url, **kw: _FakeResponse(status_code=400, json_data=leaky),
    )
    try:
        gemini_voice.speak("hello")
        raised = None
    except gemini_voice.GeminiVoiceError as exc:
        raised = exc
    assert raised is not None
    assert "AIzaSySECRET123" not in str(raised)
    assert "aistudio.google.com" not in str(raised)


def test_gemini_speak_no_audio_is_error(monkeypatch):
    monkeypatch.setattr(
        gemini_voice, "_post", lambda url, **kw: _FakeResponse(json_data={"steps": []})
    )
    try:
        gemini_voice.speak("hello")
        raised = None
    except gemini_voice.GeminiVoiceError as exc:
        raised = exc
    assert raised is not None


def test_speak_route_gemini_provider_returns_wav(monkeypatch):
    monkeypatch.setattr(settings, "TTS_PROVIDER", "gemini")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-key")
    monkeypatch.setattr(
        gemini_voice, "speak", lambda text: b"RIFF-fake-wav-bytes"
    )

    client = TestClient(app.app)
    r = client.post("/api/voice/speak", json={"text": "hello"})
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "audio/wav"
    assert r.content == b"RIFF-fake-wav-bytes"


def test_speak_route_gemini_provider_requires_key(monkeypatch):
    monkeypatch.setattr(settings, "TTS_PROVIDER", "gemini")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "")
    client = TestClient(app.app)
    r = client.post("/api/voice/speak", json={"text": "hello"})
    assert r.status_code == 503, r.text
    assert "GEMINI_API_KEY" in r.json()["detail"]


def test_speak_route_openrouter_provider_unaffected(monkeypatch):
    """Default provider: OpenRouter speak keeps working exactly as before."""
    from service import voice_service

    monkeypatch.setattr(settings, "TTS_PROVIDER", "openrouter")
    monkeypatch.setattr(settings, "TTS_MODEL", "tts-model")
    monkeypatch.setattr(settings, "TTS_VOICE", "")
    monkeypatch.setattr(
        voice_service,
        "_post",
        lambda url, **kw: type("R", (), {"status_code": 200, "content": b"mp3", "text": ""})(),
    )
    client = TestClient(app.app)
    r = client.post("/api/voice/speak", json={"text": "hello"})
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "audio/mpeg"
