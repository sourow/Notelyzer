"""Documents controller: upload + file download routes (Task 2)."""
from __future__ import annotations

import asyncio
import time

from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse

from config import settings
from controller.auth_controller import require_user
from models.memory import MemoryResponse, MemoryUpdateRequest
from models.passage import PassageRequest, PassageResult
from models.tutor import TurnExchangeRequest
from models.whiteboard import (
    WhiteboardEditRequest,
    WhiteboardExplainRequest,
    WhiteboardListResponse,
    WhiteboardPageResponse,
)
from service import (
    document_repository,
    document_service,
    memory_service,
    passage_service,
    whiteboard_service,
)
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


@router.get("/api/documents")
def list_documents(response: Response, user: dict = Depends(require_user)):
    response.headers["Cache-Control"] = "no-store"
    return {"documents": document_repository.list_documents(user_id=user["id"])}


@router.post("/api/documents/upload")
async def upload(file: UploadFile = File(...), user: dict = Depends(require_user)):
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
        return store_upload(data, file.filename or "unnamed", kind, user_id=user["id"])
    except DocumentError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/api/documents/current")
def current_document(response: Response, user: dict = Depends(require_user)):
    metadata = document_repository.current_document(user_id=user["id"])
    if metadata is None:
        return Response(status_code=204, headers={"Cache-Control": "no-store"})
    response.headers["Cache-Control"] = "no-store"
    return metadata


@router.get("/api/documents/{document_id}")
def get_document(document_id: str, response: Response, user: dict = Depends(require_user)):
    try:
        metadata = document_service.load_document(document_id, user_id=user["id"])
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Document not found") from None
    response.headers["Cache-Control"] = "no-store"
    return metadata


@router.get("/api/documents/{document_id}/file")
def get_file(document_id: str, user: dict = Depends(require_user)):
    metadata = document_repository.source_metadata(document_id, user_id=user["id"])
    if metadata is None:
        raise HTTPException(status_code=404, detail="Document not found")

    resolved = resolve_source(document_id)
    if resolved is not None:
        path, media_type = resolved
        return FileResponse(
            path, media_type=media_type, headers={"Cache-Control": "no-store"}
        )

    media_type, source_size = metadata
    return StreamingResponse(
        document_repository.iter_source_chunks(document_id, user_id=user["id"]),
        media_type=media_type,
        headers={"Content-Length": str(source_size), "Cache-Control": "no-store"},
    )


@router.delete("/api/documents/{document_id}")
def delete_file(document_id: str, user: dict = Depends(require_user)):
    if document_repository.source_metadata(document_id, user_id=user["id"]) is None:
        raise HTTPException(status_code=404, detail="Document not found")
    document_repository.delete_document(document_id, user_id=user["id"])
    return Response(status_code=204)


@router.get("/api/documents/{document_id}/turns")
def get_turns(document_id: str, response: Response, user: dict = Depends(require_user)):
    if not document_repository.document_exists(document_id, user_id=user["id"]):
        raise HTTPException(status_code=404, detail="Document not found")
    response.headers["Cache-Control"] = "no-store"
    return {
        "turns": document_repository.get_history(
            document_id, limit=40, user_id=user["id"]
        )
    }


@router.post("/api/documents/{document_id}/turns", status_code=204)
def save_turns(
    document_id: str,
    req: TurnExchangeRequest,
    request: Request,
    user: dict = Depends(require_user),
):
    require_same_origin(request)
    try:
        document_repository.append_exchange(
            document_id, req.question, req.answer, user_id=user["id"]
        )
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Document not found") from None
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


@router.post("/api/documents/{document_id}/supporting-passage", response_model=PassageResult)
async def supporting_passage(document_id: str, req: PassageRequest, request: Request, user: dict = Depends(require_user)):
    if not settings.LOCAL_EVIDENCE_ENABLED:
        raise HTTPException(status_code=404, detail="Local evidence is disabled")
    require_same_origin(request)
    deadline = time.monotonic() + passage_service.LOOKUP_SECONDS
    try:
        return await asyncio.wait_for(
            asyncio.to_thread(passage_service.find_passages, document_id, req, deadline, user_id=user["id"]),
            timeout=passage_service.LOOKUP_SECONDS,
        )
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Document not found") from None
    except passage_service.InvalidAnchor:
        raise HTTPException(status_code=422, detail="anchor_page is outside the document") from None
    except (TimeoutError, DocumentError, ValueError, OSError):
        return JSONResponse(status_code=503, content={"status": "unavailable", "passages": []})


def _memory_disabled_check(request: Request) -> None:
    if not settings.LOCAL_MEMORY_ENABLED:
        raise HTTPException(status_code=404, detail="Local memory is disabled")
    require_same_origin(request)


@router.get("/api/documents/{document_id}/memory", response_model=MemoryResponse)
def get_memory(
    document_id: str,
    request: Request,
    response: Response,
    user: dict = Depends(require_user),
):
    _memory_disabled_check(request)
    try:
        record = document_repository.get_memory(document_id, user_id=user["id"])
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Document not found") from None
    response.headers["Cache-Control"] = "no-store"
    return MemoryResponse(
        summary=record["summary"],
        turn_count=record["turn_count"],
        updated_at=record["updated_at"],
    )


@router.post("/api/documents/{document_id}/memory", response_model=MemoryResponse)
async def update_memory(
    document_id: str,
    req: MemoryUpdateRequest,
    request: Request,
    response: Response,
    user: dict = Depends(require_user),
):
    _memory_disabled_check(request)
    try:
        existing = document_repository.get_memory(document_id, user_id=user["id"])
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Document not found") from None

    document_label = f"{existing['filename']} ({existing['page_count']} pages)"
    turns = [turn.model_dump() for turn in req.turns]
    generated = await memory_service.summarize(
        document_label, existing["summary"], turns
    )
    response.headers["Cache-Control"] = "no-store"
    if generated is None:
        response.headers["X-Memory-Status"] = "skipped"
        return MemoryResponse(
            summary=existing["summary"],
            turn_count=existing["turn_count"],
            updated_at=existing["updated_at"],
        )
    if generated == "NO_UPDATE":
        response.headers["X-Memory-Status"] = "no_update"
        return MemoryResponse(
            summary=existing["summary"],
            turn_count=existing["turn_count"],
            updated_at=existing["updated_at"],
        )

    try:
        saved = document_repository.save_memory(
            document_id, generated, len(turns), user_id=user["id"]
        )
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Document not found") from None
    response.headers["X-Memory-Status"] = "saved"
    return MemoryResponse(**saved)


@router.delete("/api/documents/{document_id}/memory", status_code=204)
def delete_memory(
    document_id: str,
    request: Request,
    user: dict = Depends(require_user),
):
    _memory_disabled_check(request)
    try:
        document_repository.delete_memory(document_id, user_id=user["id"])
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Document not found") from None
    return Response(status_code=204, headers={"Cache-Control": "no-store"})


@router.get("/api/documents/{document_id}/whiteboard", response_model=WhiteboardListResponse)
def list_whiteboard_pages(
    document_id: str,
    response: Response,
    user: dict = Depends(require_user),
):
    try:
        pages = whiteboard_service.list_pages(document_id, user_id=user["id"])
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Document not found") from None
    response.headers["Cache-Control"] = "no-store"
    return WhiteboardListResponse(pages=pages)


@router.post(
    "/api/documents/{document_id}/whiteboard/explain",
    response_model=WhiteboardPageResponse,
    status_code=201,
)
async def create_whiteboard_page(
    document_id: str,
    req: WhiteboardExplainRequest,
    request: Request,
    response: Response,
    user: dict = Depends(require_user),
):
    require_same_origin(request)
    try:
        page = await whiteboard_service.generate_whiteboard_page(
            document_id,
            source_page=req.source_page,
            mark_text=req.mark_text,
            selection=req.selection,
            question=req.question,
            crop_base64=req.crop_base64,
            crop_mime=req.crop_mime,
            continue_from_page_id=req.continue_from_page_id,
            user_id=user["id"],
        )
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Document not found") from None
    except whiteboard_service.WhiteboardError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from None
    response.headers["Cache-Control"] = "no-store"
    return WhiteboardPageResponse(**page)


@router.patch(
    "/api/documents/{document_id}/whiteboard/{page_id}",
    response_model=WhiteboardPageResponse,
)
async def edit_whiteboard_page(
    document_id: str,
    page_id: str,
    req: WhiteboardEditRequest,
    request: Request,
    response: Response,
    user: dict = Depends(require_user),
):
    require_same_origin(request)
    try:
        page = await whiteboard_service.edit_whiteboard_page(
            document_id,
            page_id,
            instruction=req.instruction,
            annotated_image_base64=req.annotated_image_base64,
            annotated_image_mime=req.annotated_image_mime,
            target_section=req.target_section,
            restore_title=req.restore_title,
            restore_notes_md=req.restore_notes_md,
            restore_diagram_svg=req.restore_diagram_svg,
            restore_sections_json=req.restore_sections_json,
            user_id=user["id"],
        )
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Document not found") from None
    except KeyError:
        raise HTTPException(status_code=404, detail="Whiteboard page not found") from None
    except whiteboard_service.WhiteboardError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from None
    response.headers["Cache-Control"] = "no-store"
    return WhiteboardPageResponse(**page)


@router.get("/api/documents/{document_id}/whiteboard/{page_id}/image")
def get_whiteboard_image(
    document_id: str,
    page_id: str,
    user: dict = Depends(require_user),
):
    try:
        img = whiteboard_service.get_page_image(document_id, page_id, user_id=user["id"])
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Document not found") from None
    if img is None:
        raise HTTPException(status_code=404, detail="Whiteboard image not found")
    blob, mime = img
    return Response(content=blob, media_type=mime, headers={"Cache-Control": "no-store"})


@router.delete("/api/documents/{document_id}/whiteboard/{page_id}", status_code=204)
def delete_whiteboard_page(
    document_id: str,
    page_id: str,
    request: Request,
    user: dict = Depends(require_user),
):
    require_same_origin(request)
    try:
        deleted = whiteboard_service.delete_page(document_id, page_id, user_id=user["id"])
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Document not found") from None
    if not deleted:
        raise HTTPException(status_code=404, detail="Whiteboard page not found")
    return Response(status_code=204, headers={"Cache-Control": "no-store"})
