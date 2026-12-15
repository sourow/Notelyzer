"""Tutor controller: POST /api/tutor/ask (SSE streaming ask),
POST /api/tutor/ask-crop (pen-mark crop asks, Live Watcher demo slice),
GET /api/usage."""
from __future__ import annotations

import base64
import json
import logging
from typing import Iterator

from service import ai_service
from service import document_repository, document_service
from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import StreamingResponse

from config import settings
from models.evidence import TermHintRequest, TermHintResponse
from models.tutor import AskRequest
from service import term_helper
from service.local_evidence import require_same_origin
from service.context_service import build_context
from service.usage_logger import append as usage_append, summarize

router = APIRouter()

logger = logging.getLogger(__name__)

_HISTORY: dict[str, list[dict]] = {}

# Crop uploads are page-region PNGs (Spec §4.2.9); 10 MB is generous.
_MAX_CROP_MB = 10
_CROP_TYPES = {"image/png", "image/jpeg", "image/webp"}


def _load_document(document_id: str) -> dict:
    try:
        return document_service.load_document(document_id)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Document not found") from None


def _load_history(document_id: str) -> list[dict]:
    if document_id not in _HISTORY:
        history = document_repository.get_history(document_id)
        if history:
            _HISTORY[document_id] = history
        else:
            return []
    return _HISTORY[document_id]


@router.post("/api/tutor/ask")
async def ask(req: AskRequest):
    doc = _load_document(req.document_id)
    pages = doc["pages"]
    page_count = int(doc["page_count"])
    page = max(1, min(req.page, page_count))
    filename = doc.get("filename", "document")
    history = _load_history(req.document_id)
    messages = build_context(
        [{**pg, "filename": filename} for pg in pages],
        page,
        req.selection,
        req.question,
        history,
    )

    def event_stream() -> Iterator[str]:
        assistant_parts: list[str] = []
        try:
            for event in ai_service.stream_with_fallback(messages):
                if event["type"] == "delta":
                    assistant_parts.append(event["text"])
                    yield f'data: {{"type": "delta", "text": {json.dumps(event["text"])}}}\n\n'
                elif event["type"] == "done":
                    usage = event["usage"]
                    answer = "".join(assistant_parts)
                    turn = [
                        {"role": "user", "content": req.question},
                        {"role": "assistant", "content": answer},
                    ]
                    _HISTORY[req.document_id] = (history + turn)[-12:]
                    document_repository.append_turn(req.document_id, "user", req.question)
                    document_repository.append_turn(req.document_id, "assistant", answer)
                    usage_append(
                        {
                            "model": settings.FAST_MODEL,
                            "input_tokens": usage.get("input"),
                            "output_tokens": usage.get("output"),
                            "cost_usd": None,
                        }
                    )
                    yield f'data: {{"type": "done", "usage": {json.dumps(usage)}}}\n\n'
                    return
        except Exception as exc:  # provider failure after fallback
            # Full detail goes to server logs only; the client gets a safe
            # summary (raw provider bodies leak key-management URLs, e.g. a
            # 403 key limit).
            logger.exception("tutor ask failed")
            message = ai_service.client_error_message(exc)
            yield f'data: {{"type": "error", "message": {json.dumps(message)}}}\n\n'

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@router.post("/api/tutor/ask-crop")
async def ask_crop(
    document_id: str = Form(...),
    page: int = Form(...),
    question: str = Form(...),
    selection: str = Form(""),
    text_under_mark: str = Form(""),
    tool: str = Form("pen"),
    crop: UploadFile = File(...),
):
    """Multimodal ask (Live Watcher demo slice, Spec §5/§6): the crop of the
    student's pen/highlighter mark travels as a multipart file next to the
    question metadata. Same SSE contract as /api/tutor/ask."""
    doc = _load_document(document_id)
    pages = doc["pages"]
    page_count = int(doc["page_count"])
    page = max(1, min(page, page_count))
    filename = doc.get("filename", "document")
    history = _load_history(document_id)

    content_type = (crop.content_type or "").split(";")[0].strip().lower()
    if content_type not in _CROP_TYPES:
        raise HTTPException(status_code=415, detail="Crop must be a PNG/JPEG/WebP image")
    crop_bytes = await crop.read()
    if len(crop_bytes) > _MAX_CROP_MB * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Crop image too large")

    messages = build_context(
        [{**pg, "filename": filename} for pg in pages],
        page,
        selection,
        question,
        history,
    )

    if settings.VISION_MODEL:
        marked = (
            "The student marked a region of the page with their "
            f"{'highlighter' if tool == 'highlighter' else 'pen'} — the marked "
            "region is attached as an image (ink drawn over the document)."
        )
        if text_under_mark.strip():
            marked += f" Text under the mark: {text_under_mark.strip()}"
        last = messages[-1]
        messages[-1] = {
            "role": "user",
            "content": [
                {"type": "text", "text": f"{last['content']}\n\n{marked}"},
                {
                    "type": "image_url",
                    "image_url": {
                        "url": "data:%s;base64,%s"
                        % (content_type, base64.b64encode(crop_bytes).decode("ascii"))
                    },
                },
            ],
        }
        model = settings.VISION_MODEL
    else:
        # Graceful degradation: no vision model configured → text-only ask
        # carrying the text under the mark (Spec §4.2.8 covers typed PDFs).
        note = "The student marked a region of the page with their pen."
        if text_under_mark.strip():
            note += f" Text under the mark: {text_under_mark.strip()}"
        messages[-1] = {"role": "user", "content": f"{messages[-1]['content']}\n\n{note}"}
        model = settings.FAST_MODEL

    def event_stream() -> Iterator[str]:
        assistant_parts: list[str] = []
        try:
            for event in ai_service.stream_completion(messages, model):
                if event["type"] == "delta":
                    assistant_parts.append(event["text"])
                    yield f'data: {{"type": "delta", "text": {json.dumps(event["text"])}}}\n\n'
                elif event["type"] == "done":
                    usage = event["usage"]
                    answer = "".join(assistant_parts)
                    turn = [
                        {"role": "user", "content": question},
                        {"role": "assistant", "content": answer},
                    ]
                    _HISTORY[document_id] = (history + turn)[-12:]
                    document_repository.append_turn(document_id, "user", question)
                    document_repository.append_turn(document_id, "assistant", answer)
                    usage_append(
                        {
                            "model": model,
                            "input_tokens": usage.get("input"),
                            "output_tokens": usage.get("output"),
                            "cost_usd": None,
                        }
                    )
                    yield f'data: {{"type": "done", "usage": {json.dumps(usage)}}}\n\n'
                    return
        except Exception as exc:  # provider failure
            # Full detail stays in server logs; the client gets a safe summary.
            logger.exception("tutor ask-crop failed")
            message = ai_service.client_error_message(exc)
            yield f'data: {{"type": "error", "message": {json.dumps(message)}}}\n\n'

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@router.post("/api/tutor/term-hint", response_model=TermHintResponse)
async def term_hint(req: TermHintRequest, request: Request):
    if not settings.LOCAL_TERM_HELPER_ENABLED:
        raise HTTPException(404, "Term helper is disabled")
    require_same_origin(request)
    return TermHintResponse(term=await term_helper.extract_term(req.transcript))


@router.get("/api/usage")
def usage():
    return summarize()
