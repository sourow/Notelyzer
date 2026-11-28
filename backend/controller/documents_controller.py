"""Documents controller: upload + file download routes (Task 2)."""
from __future__ import annotations

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import FileResponse

from config import settings
from service.document_service import (
    DocumentError,
    detect_type,
    resolve_source,
    store_upload,
)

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
    if resolved is None:
        raise HTTPException(status_code=404, detail="Document not found")
    path, media_type = resolved
    return FileResponse(path, media_type=media_type)
