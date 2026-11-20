"""Voice controller (Spec §6): POST /api/voice/transcribe (multipart audio
→ transcript) and POST /api/voice/speak (text → mp3 audio bytes)."""
from __future__ import annotations

import logging

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import Response

from config import settings
from models.voice import SpeakRequest
from service import voice_service

router = APIRouter()

logger = logging.getLogger(__name__)

# OpenRouter's multipart cap is 25 MB; recordings are minutes-long WebM.
_MAX_AUDIO_MB = 25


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
