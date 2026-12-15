"""Documents controller: upload + file download routes (Task 2)."""
from __future__ import annotations

import asyncio
import time

from fastapi import APIRouter, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse

from config import settings
from models.passage import PassageRequest, PassageResult
from service import document_repository, passage_service
from service.document_service import (
    DocumentError,
    detect_type,
    resolve_source,
    store_upload,
)
from service.local_evidence import require_same_origin

router = APIRouter()

_ACCEPTED = {"pdf", "jpeg", "png", "webp"}


def _max_bytes() -> int:
    return settings.MAX_UPLOAD_MB * 1024 * 1024


@router.post("/api/documents/upload")
async def upload(file: UploadFile = File(...)):
    limit = _max_bytes()
    too_large = HTTPException(
        status_code=413,
        detail=f"File too large. Limit is {settings.MAX_UPLOAD_MB} MB.",
    )
    if file.size is not None and file.size > limit:
        raise too_large

    data = await file.read(limit + 1)
    if len(data) > limit:
        raise too_large

    kind = detect_type(data[:16])
    if kind is None or kind not in _ACCEPTED:
        accepted = ", ".join(sorted(_ACCEPTED)).upper()
        raise HTTPException(
            status_code=415,
            detail=f"Unsupported type. Accepted: {accepted}",
        )

    try:
        return store_upload(data, file.filename or "unnamed", kind)
    except DocumentError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/api/documents/{document_id}/file")
def get_file(document_id: str):
    resolved = resolve_source(document_id)
    if resolved is not None:
        path, media_type = resolved
        return FileResponse(path, media_type=media_type)

    metadata = document_repository.source_metadata(document_id)
    if metadata is None:
        raise HTTPException(status_code=404, detail="Document not found")
    media_type, source_size = metadata
    return StreamingResponse(
        document_repository.iter_source_chunks(document_id),
        media_type=media_type,
        headers={"Content-Length": str(source_size), "Cache-Control": "no-store"},
    )


@router.delete("/api/documents/{document_id}")
def delete_file(document_id: str):
    if document_repository.source_metadata(document_id) is None:
        raise HTTPException(status_code=404, detail="Document not found")
    document_repository.delete_document(document_id)
    document_repository.clear_history(document_id)
    from controller import tutor_controller
    tutor_controller._HISTORY.pop(document_id, None)
    return Response(status_code=204)


@router.post("/api/documents/{document_id}/supporting-passage", response_model=PassageResult)
async def supporting_passage(document_id: str, req: PassageRequest, request: Request):
    if not settings.LOCAL_EVIDENCE_ENABLED:
        raise HTTPException(status_code=404, detail="Local evidence is disabled")
    require_same_origin(request)
    deadline = time.monotonic() + passage_service.LOOKUP_SECONDS
    try:
        return await asyncio.wait_for(
            asyncio.to_thread(passage_service.find_passages, document_id, req, deadline),
            timeout=passage_service.LOOKUP_SECONDS,
        )
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Document not found") from None
    except passage_service.InvalidAnchor:
        raise HTTPException(status_code=422, detail="anchor_page is outside the document") from None
    except (TimeoutError, DocumentError, ValueError, OSError):
        return JSONResponse(status_code=503, content={"status": "unavailable", "passages": []})
