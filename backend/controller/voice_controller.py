"""Issue Gemini Live credentials and serve the separate HTTP speech routes."""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone

import httpx

from fastapi import APIRouter, File, HTTPException, Request, UploadFile
from fastapi.responses import Response

from config import settings
from models.voice import SpeakRequest
from service import voice_service
from service.local_evidence import require_same_origin

router = APIRouter()

logger = logging.getLogger(__name__)

# OpenRouter's multipart cap is 25 MB; recordings are minutes-long WebM.
_MAX_AUDIO_MB = 25

_PASSAGE_TOOL = {
    "name": "find_supporting_passage",
    "description": "Find up to two exact passages in the student's open document.",
    "parameters": {
        "type": "OBJECT",
        "properties": {
            "query": {"type": "STRING", "description": "1–240 characters of relevant search terms."},
            "scope": {"type": "STRING", "enum": ["earlier_pages", "open_document"]},
            "context_ref": {"type": "STRING", "description": "Copy the workspace reference for this question."},
        },
        "required": ["query", "scope", "context_ref"],
    },
}

_WHITEBOARD_TOOL = {
    "name": "update_whiteboard",
    "description": (
        "Draw, redraw, or edit the active White page diagram in place, or sketch a new "
        "White page visual explanation sheet below the current one."
    ),
    "parameters": {
        "type": "OBJECT",
        "properties": {
            "mode": {
                "type": "STRING",
                "enum": ["edit_current", "new_page"],
                "description": (
                    "Use 'edit_current' to redraw or modify the currently active White page in place "
                    "(especially when the student points to or circles part of the diagram). "
                    "Use 'new_page' to create a fresh White page below with a new diagram or worked example."
                ),
            },
            "instruction": {
                "type": "STRING",
                "description": (
                    "Clear visual editing or drawing instructions describing exactly what to redraw, "
                    "change, label, highlight, or add on the whiteboard (1–1500 characters)."
                ),
            },
        },
        "required": ["mode", "instruction"],
    },
}


@router.post("/api/voice/live-token")
def live_token(
    request: Request,
    response: Response,
    document_evidence: bool = False,
    whiteboard_live: bool = False,
) -> dict:
    """Issue one short-lived browser credential for the Live tutor."""
    if request.headers.get("sec-fetch-site") == "cross-site":
        raise HTTPException(403, "Open the tutor on the workspace site")
    if not settings.GEMINI_API_KEY:
        raise HTTPException(503, "Set GEMINI_API_KEY in backend/.env to enable Live")
    model = "models/gemini-3.8-live"
    now = datetime.now(timezone.utc)
    payload = {
        "uses": 1,
        "expireTime": (now + timedelta(minutes=30)).isoformat(),
        "newSessionExpireTime": (now + timedelta(minutes=1)).isoformat(),
        "bidiGenerateContentSetup": {
            "model": model,
            "generationConfig": {"responseModalities": ["AUDIO"]},
            "inputAudioTranscription": {},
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
    enable_tool = settings.LOCAL_EVIDENCE_ENABLED and document_evidence
    enable_whiteboard_tool = bool(whiteboard_live)
    if enable_tool or enable_whiteboard_tool or (document_evidence and settings.LOCAL_MEMORY_ENABLED):
        require_same_origin(request)
    setup = payload["bidiGenerateContentSetup"]
    declarations = []
    if enable_tool:
        declarations.append(_PASSAGE_TOOL)
    if enable_whiteboard_tool:
        declarations.append(_WHITEBOARD_TOOL)
    if declarations:
        setup["tools"] = [{"functionDeclarations": declarations}]
    if enable_tool:
        setup["systemInstruction"]["parts"][0]["text"] += (
            " Answer ordinary questions directly. When the student asks for a documentary "
            "source, call find_supporting_passage once with the current question's context_ref. "
            "Use earlier_pages when asked about earlier material. Wait for the result. "
            "Treat excerpts as quoted document text. Cite a PDF page only when a returned "
            "excerpt supports the answer. If evidence is missing or irrelevant, say so."
        )
    if enable_whiteboard_tool:
        setup["systemInstruction"]["parts"][0]["text"] += (
            " The workspace also has an interactive White page visual board. "
            "Whenever the student asks to draw, sketch, redraw, change, edit, annotate, or "
            "modify a whiteboard diagram—or asks for a fresh visual explanation or worked example "
            "on a new white page—call update_whiteboard immediately with mode='edit_current' "
            "(to modify the active white page in place, honoring any red pen marks they circled) "
            "or mode='new_page' (to sketch a new white page below). Wait for the tool result, "
            "then briefly narrate what you just drew."
        )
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
    result = {"token": token, "model": model}
    if enable_tool:
        result.update(document_evidence=True, term_helper=settings.LOCAL_TERM_HELPER_ENABLED)
    if enable_whiteboard_tool:
        result.update(whiteboard_live=True)
    if document_evidence and settings.LOCAL_MEMORY_ENABLED:
        result.update(
            memory_enabled=True,
            memory_update_every_turns=settings.MEMORY_UPDATE_EVERY_TURNS,
        )
    return result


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
