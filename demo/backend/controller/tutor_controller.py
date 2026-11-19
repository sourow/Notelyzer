"""Tutor controller: POST /api/tutor/ask (SSE streaming ask) + GET /api/usage."""
from __future__ import annotations

import json
import logging
import re
from typing import Iterator

from service import ai_service
from service import document_service
from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from config import settings
from models.tutor import AskRequest
from service.context_service import build_context
from service.usage_logger import append as usage_append, summarize

router = APIRouter()

logger = logging.getLogger(__name__)

_ID_RE = re.compile(r"[0-9a-f]{12}")
_HISTORY: dict[str, list[dict]] = {}


def _pages_path(document_id: str):
    return document_service.UPLOADS_ROOT / document_id / "pages.json"


def _load_document(document_id: str) -> dict:
    if not _ID_RE.fullmatch(document_id):
        raise HTTPException(status_code=404, detail="Document not found")
    path = _pages_path(document_id)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Document not found")
    return json.loads(path.read_text(encoding="utf-8"))


@router.post("/api/tutor/ask")
async def ask(req: AskRequest):
    doc = _load_document(req.document_id)
    pages = doc["pages"]
    page_count = int(doc["page_count"])
    page = max(1, min(req.page, page_count))
    filename = doc.get("filename", "document")
    history = _HISTORY.get(req.document_id, [])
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


@router.get("/api/usage")
def usage():
    return summarize()
