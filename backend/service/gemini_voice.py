"""Gemini TTS — Google origin source (gemini-3.8-flash-lite-tts) with its own
``GEMINI_API_KEY``, separate from the OpenRouter key (owner request,
2026-11-20). Only text-to-speech lives here; STT stays on OpenRouter.

Endpoint: POST https://generativelanguage.googleapis.com/v1beta/interactions
Unary requests return complete WAV audio (audio/wav, 24 kHz mono 16-bit PCM
with a RIFF header), so the bytes go straight to the browser. The same
client-safe error rule as everywhere else (commit b506292): raw provider
bodies are logged server-side only."""
from __future__ import annotations

import base64
import logging

import httpx

from config import settings

logger = logging.getLogger(__name__)

_SPEAK_TIMEOUT = 120.0
_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"


class GeminiVoiceError(Exception):
    """Gemini TTS failed; message is client-safe."""


def _post(url: str, **kwargs) -> httpx.Response:
    """HTTP boundary (tests monkeypatch this)."""
    return httpx.post(url, **kwargs)


def speak(text: str) -> bytes:
    """Synthesize speech via Gemini 3.8 TTS; returns WAV bytes."""
    payload = {
        "model": settings.GEMINI_TTS_MODEL,
        "input": [
            {
                "type": "user_input",
                "content": [{"type": "text", "text": text}],
            }
        ],
        "response_format": {"type": "audio"},
        "generation_config": {
            "speech_config": [{"voice": settings.GEMINI_TTS_VOICE or "Kore"}]
        },
    }
    resp = _post(
        _URL,
        headers={"x-goog-api-key": settings.GEMINI_API_KEY},
        json=payload,
        timeout=_SPEAK_TIMEOUT,
    )
    if resp.status_code >= 400:
        logger.warning(
            "gemini tts failed: %s %s", resp.status_code, resp.text[:500]
        )
        raise GeminiVoiceError(
            "Gemini text-to-speech failed - check GEMINI_API_KEY, its Google "
            "billing, and GEMINI_TTS_MODEL."
        )
    audio = _extract_audio(resp)
    if not audio:
        logger.warning("gemini tts returned no audio content")
        raise GeminiVoiceError("Gemini text-to-speech returned no audio - try again.")
    return audio


def _extract_audio(resp: httpx.Response) -> bytes:
    """Pull the base64 audio out of steps[].content[] (raw REST shape)."""
    try:
        data = resp.json()
    except ValueError:  # non-JSON body
        logger.warning("gemini tts returned a non-JSON body")
        return b""
    for step in data.get("steps", []):
        for part in step.get("content", []):
            if part.get("type") == "audio" and part.get("data"):
                return base64.b64decode(part["data"])
    return b""
