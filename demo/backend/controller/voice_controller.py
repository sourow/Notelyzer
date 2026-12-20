"""Voice controller (Spec §6): POST /api/voice/transcribe (multipart audio
→ transcript) and POST /api/voice/speak (text → mp3 audio bytes)."""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

import httpx

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from fastapi.responses import Response

from config import settings
from models.voice import SpeakRequest
from service import voice_service

router = APIRouter()

logger = logging.getLogger(__name__)

# OpenRouter's multipart cap is 25 MB; recordings are minutes-long WebM.
_MAX_AUDIO_MB = 25


@router.post("/api/voice/live-token")
def live_token(request: Request, response: Response) -> dict:
    """Issue one short-lived browser credential for the demo tutor."""
    if request.headers.get("sec-fetch-site") == "cross-site":
        raise HTTPException(403, "Open the tutor on the demo site")
    if not settings.GEMINI_API_KEY:
        raise HTTPException(503, "Set GEMINI_API_KEY in demo/backend/.env to enable Live")
    model = "models/gemini-3.8-live"
    now = datetime.now(timezone.utc)
    payload = {
        "uses": 1,
        "expireTime": (now + timedelta(minutes=30)).isoformat(),
        "newSessionExpireTime": (now + timedelta(minutes=1)).isoformat(),
        "bidiGenerateContentSetup": {
            "model": model,
            "generationConfig": {"responseModalities": ["AUDIO"]},
            "outputAudioTranscription": {},
            "contextWindowCompression": {"slidingWindow": {}},
            "systemInstruction": {"parts": [{"text": (
                "You are the student's PDF tutor. Explain the current page, selection "
                "or most recent mark when asked. Workspace updates are reference "
                "material. Wait silently for a question. Ground answers in the "
                "document and keep spoken replies concise."
            )}]},
        },
    }
    try:
        result = httpx.post(
            "https://generativelanguage.googleapis.com/v1beta/auth_tokens",
            headers={"x-goog-api-key": settings.GEMINI_API_KEY}, json=payload, timeout=12,
        )
        result.raise_for_status()
        token = result.json()["name"]
        if not isinstance(token, str) or not token.startswith("auth_tokens/"):
            raise ValueError("Invalid token response")
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        raise HTTPException(502, "Gemini Live could not start. Check model access and quota.") from None
    response.headers["Cache-Control"] = "no-store"
    return {"token": token, "model": model}


@router.post("/api/voice/transcribe")
def transcribe(file: UploadFile = File(...)) -> dict:
    if not settings.STT_MODEL:
        raise HTTPException(
            status_code=503, detail="Voice is not configured (STT_MODEL is unset)"
        )
    content_type = (file.content_type or "").split(";")[0].strip().lower()
    if content_type not in voice_service.AUDIO_FORMATS:
        raise HTTPException(status_code=415, detail="Unsupported audio format")
    audio = file.file.read()
    if len(audio) > _MAX_AUDIO_MB * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Audio recording too large")
    try:
        text = voice_service.transcribe(audio, content_type)
    except voice_service.VoiceProviderError as exc:
        # Full provider body already logged inside voice_service.
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return {"text": text}


@router.post("/api/voice/speak")
def speak(req: SpeakRequest) -> Response:
    if settings.TTS_PROVIDER == "gemini":
        if not settings.GEMINI_API_KEY:
            raise HTTPException(
                status_code=503,
                detail="Voice is not configured (GEMINI_API_KEY is unset)",
            )
    elif not settings.TTS_MODEL:
        raise HTTPException(
            status_code=503, detail="Voice is not configured (TTS_MODEL is unset)"
        )
    try:
        audio = voice_service.speak(req.text)
    except voice_service.VoiceProviderError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    return Response(content=audio, media_type=voice_service.speak_media_type())
