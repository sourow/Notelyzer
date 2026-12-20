"""OpenRouter audio endpoints: speech-to-text and text-to-speech (Spec §3.1).

Direct HTTP via httpx — never the OpenAI SDK: the audio API is a separate
surface from chat completions (Spec §3.1). Same base URL and API key as
chat. Provider bodies are logged server-side only; callers raise
:class:`VoiceProviderError` whose message is safe to show the client
(same rule as ai_service.client_error_message, commit b506292).

TTS provider dispatch: ``TTS_PROVIDER=gemini`` routes text-to-speech to
Google's origin source (``service.gemini_voice``, its own GEMINI_API_KEY)
instead of OpenRouter; STT always stays on OpenRouter."""
from __future__ import annotations

import logging

import httpx

from config import settings

logger = logging.getLogger(__name__)

# OpenRouter's upstream transcription timeout is ~60 s; speech gets more
# headroom for longer answers.
_TRANSCRIBE_TIMEOUT = 60.0
_SPEAK_TIMEOUT = 120.0

# Content types the browser MediaRecorder / Safari produce, mapped to the
# file extension hint sent with the multipart upload (Spec §3.1 formats).
AUDIO_FORMATS: dict[str, str] = {
    "audio/webm": "webm",
    "audio/mp4": "m4a",
    "audio/m4a": "m4a",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/ogg": "ogg",
    "audio/aac": "aac",
}


class VoiceProviderError(Exception):
    """OpenRouter audio endpoint failed; message is client-safe."""


def _post(url: str, **kwargs) -> httpx.Response:
    """HTTP boundary (tests monkeypatch this)."""
    return httpx.post(url, **kwargs)


def _bearer() -> str:
    return f"Bearer {settings.OPENROUTER_API_KEY}"


def transcribe(audio: bytes, content_type: str) -> str:
    """Transcribe a recording via POST /audio/transcriptions (multipart)."""
    mime = content_type.split(";")[0].strip().lower()
    fmt = AUDIO_FORMATS.get(mime)
    if fmt is None:
        raise VoiceProviderError("Unsupported audio format.")
    resp = _post(
        f"{settings.OPENROUTER_BASE_URL}/audio/transcriptions",
        headers={"Authorization": _bearer()},
        files={"file": (f"recording.{fmt}", audio, mime)},
        data={"model": settings.STT_MODEL},
        timeout=_TRANSCRIBE_TIMEOUT,
    )
    if resp.status_code >= 400:
        logger.warning(
            "voice transcribe failed: %s %s", resp.status_code, resp.text[:500]
        )
        raise VoiceProviderError(
            "Speech-to-text failed - check the OpenRouter key, its credit "
            "limit, and STT_MODEL."
        )
    text = ""
    try:
        text = str((resp.json() or {}).get("text") or "")
    except ValueError:  # non-JSON body
        logger.warning("voice transcribe returned non-JSON body")
    if not text.strip():
        logger.warning("voice transcribe returned an empty transcript")
        raise VoiceProviderError("Speech-to-text returned no transcript - try again.")
    return text


def speak(text: str) -> bytes:
    """Synthesize speech; returns audio bytes (mp3 via OpenRouter, WAV via
    Gemini — see :func:`speak_media_type`)."""
    if settings.TTS_PROVIDER == "gemini":
        from service import gemini_voice

        try:
            return gemini_voice.speak(text)
        except gemini_voice.GeminiVoiceError as exc:
            # One client-safe error type leaves the service layer.
            raise VoiceProviderError(str(exc)) from exc
    payload: dict = {
        "model": settings.TTS_MODEL,
        "input": text,
        "response_format": "mp3",
    }
    if settings.TTS_VOICE:
        payload["voice"] = settings.TTS_VOICE
    resp = _post(
        f"{settings.OPENROUTER_BASE_URL}/audio/speech",
        headers={"Authorization": _bearer()},
        json=payload,
        timeout=_SPEAK_TIMEOUT,
    )
    if resp.status_code >= 400:
        logger.warning(
            "voice speak failed: %s %s", resp.status_code, resp.text[:500]
        )
        raise VoiceProviderError(
            "Text-to-speech failed - check the OpenRouter key, its credit "
            "limit, and TTS_MODEL."
        )
    if not resp.content:
        logger.warning("voice speak returned an empty audio body")
        raise VoiceProviderError("Text-to-speech returned no audio - try again.")
    return resp.content


def speak_media_type() -> str:
    """MIME type of :func:`speak` output for the current TTS_PROVIDER."""
    return "audio/wav" if settings.TTS_PROVIDER == "gemini" else "audio/mpeg"
