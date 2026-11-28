"""Voice endpoints (Spec §6 / §3.1): POST /api/voice/transcribe and
POST /api/voice/speak — hermetic; the OpenRouter HTTP boundary
(`voice_service._post`) is monkeypatched. Error messages must be
client-safe (same rule as commit b506292): raw provider bodies never
reach the client."""
from __future__ import annotations

import json

from fastapi.testclient import TestClient

import app
from config import settings
from controller import voice_controller
from service import voice_service


class _FakeResponse:
    def __init__(self, status_code=200, json_data=None, content=b""):
        self.status_code = status_code
        self._json = json_data
        self.content = content
        self.text = json.dumps(json_data) if json_data is not None else ""

    def json(self):
        return self._json


# ---------- /api/voice/transcribe ----------


def test_transcribe_returns_text(monkeypatch):
    captured = {}

    def fake_post(url, **kwargs):
        captured["url"] = url
        captured["data"] = kwargs.get("data")
        captured["files"] = kwargs.get("files")
        return _FakeResponse(json_data={"text": "what is integration"})

    monkeypatch.setattr(voice_service, "_post", fake_post)
    monkeypatch.setattr(settings, "STT_MODEL", "stt-model")

    client = TestClient(app.app)
    r = client.post(
        "/api/voice/transcribe",
        files={"file": ("rec.webm", b"fake-webm-bytes", "audio/webm")},
    )
    assert r.status_code == 200, r.text
    assert r.json() == {"text": "what is integration"}
    assert captured["url"].endswith("/audio/transcriptions")
    assert captured["data"] == {"model": "stt-model"}
    name, content, ctype = captured["files"]["file"]
    assert name.endswith(".webm")
    assert content == b"fake-webm-bytes"
    assert ctype == "audio/webm"


def test_transcribe_rejects_unsupported_type(monkeypatch):
    monkeypatch.setattr(settings, "STT_MODEL", "test-stt")
    client = TestClient(app.app)
    r = client.post(
        "/api/voice/transcribe",
        files={"file": ("x.txt", b"zz", "text/plain")},
    )
    assert r.status_code == 415, r.text


def test_transcribe_rejects_oversize(monkeypatch):
    monkeypatch.setattr(settings, "STT_MODEL", "test-stt")
    monkeypatch.setattr(voice_controller, "_MAX_AUDIO_MB", 0)
    client = TestClient(app.app)
    r = client.post(
        "/api/voice/transcribe",
        files={"file": ("rec.webm", b"x", "audio/webm")},
    )
    assert r.status_code == 413, r.text


def test_transcribe_provider_error_is_client_safe(monkeypatch):
    leaky = {
        "error": {
            "message": (
                "Key limit exceeded (total limit). Manage it using "
                "https://openrouter.ai/workspaces/default/keys/deadbeefcafe "
                "$0.00 of $0.00 used; does not reset."
            )
        }
    }
    monkeypatch.setattr(
        voice_service,
        "_post",
        lambda url, **kw: _FakeResponse(status_code=403, json_data=leaky),
    )
    monkeypatch.setattr(settings, "STT_MODEL", "stt-model")

    client = TestClient(app.app)
    r = client.post(
        "/api/voice/transcribe",
        files={"file": ("rec.webm", b"fake", "audio/webm")},
    )
    assert r.status_code == 502, r.text
    assert "openrouter.ai" not in r.text
    assert "deadbeef" not in r.text
    assert "Key limit" not in r.text


def test_transcribe_empty_transcript_is_502(monkeypatch):
    monkeypatch.setattr(
        voice_service,
        "_post",
        lambda url, **kw: _FakeResponse(json_data={"text": "   "}),
    )
    monkeypatch.setattr(settings, "STT_MODEL", "stt-model")

    client = TestClient(app.app)
    r = client.post(
        "/api/voice/transcribe",
        files={"file": ("rec.webm", b"fake", "audio/webm")},
    )
    assert r.status_code == 502, r.text


def test_transcribe_503_when_stt_unset(monkeypatch):
    monkeypatch.setattr(settings, "STT_MODEL", "")
    client = TestClient(app.app)
    r = client.post(
        "/api/voice/transcribe",
        files={"file": ("rec.webm", b"fake", "audio/webm")},
    )
    assert r.status_code == 503, r.text


# ---------- /api/voice/speak ----------


def test_speak_returns_audio(monkeypatch):
    captured = {}

    def fake_post(url, **kwargs):
        captured["url"] = url
        captured["json"] = kwargs.get("json")
        return _FakeResponse(content=b"ID3-fake-mp3")

    monkeypatch.setattr(voice_service, "_post", fake_post)
    monkeypatch.setattr(settings, "TTS_MODEL", "tts-model")
    monkeypatch.setattr(settings, "TTS_VOICE", "")

    client = TestClient(app.app)
    r = client.post("/api/voice/speak", json={"text": "hello class"})
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "audio/mpeg"
    assert r.content == b"ID3-fake-mp3"
    assert captured["url"].endswith("/audio/speech")
    assert captured["json"]["model"] == "tts-model"
    assert captured["json"]["input"] == "hello class"
    assert captured["json"]["response_format"] == "mp3"
    assert "voice" not in captured["json"]  # no voice => provider default


def test_speak_includes_voice_when_set(monkeypatch):
    captured = {}

    def fake_post(url, **kwargs):
        captured["json"] = kwargs.get("json")
        return _FakeResponse(content=b"audio")

    monkeypatch.setattr(voice_service, "_post", fake_post)
    monkeypatch.setattr(settings, "TTS_MODEL", "tts-model")
    monkeypatch.setattr(settings, "TTS_VOICE", "nova")

    client = TestClient(app.app)
    r = client.post("/api/voice/speak", json={"text": "hello"})
    assert r.status_code == 200, r.text
    assert captured["json"]["voice"] == "nova"


def test_speak_rejects_blank_text():
    client = TestClient(app.app)
    r = client.post("/api/voice/speak", json={"text": ""})
    assert r.status_code == 422, r.text


def test_speak_provider_error_is_client_safe(monkeypatch):
    leaky = {
        "error": {
            "message": (
                "Key limit exceeded (total limit). Manage it using "
                "https://openrouter.ai/workspaces/default/keys/deadbeefcafe"
            )
        }
    }
    monkeypatch.setattr(
        voice_service,
        "_post",
        lambda url, **kw: _FakeResponse(status_code=403, json_data=leaky),
    )
    monkeypatch.setattr(settings, "TTS_MODEL", "tts-model")

    client = TestClient(app.app)
    r = client.post("/api/voice/speak", json={"text": "hello"})
    assert r.status_code == 502, r.text
    assert "openrouter.ai" not in r.text
    assert "deadbeef" not in r.text
    assert "Key limit" not in r.text


def test_speak_503_when_tts_unset(monkeypatch):
    monkeypatch.setattr(settings, "TTS_MODEL", "")
    client = TestClient(app.app)
    r = client.post("/api/voice/speak", json={"text": "hello"})
    assert r.status_code == 503, r.text
