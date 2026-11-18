"""Document upload, type detection, and page extraction (Task 2).

Magic-byte detection and PDF page text extraction via PyMuPDF. Uploads are
stored under ``data/uploads/demo/{document_id}/`` with a ``source.<ext>``
file and a ``pages.json`` sidecar.
"""
from __future__ import annotations

import json
import re
import uuid
from pathlib import Path
from typing import Optional

import pymupdf

from config import settings

BACKEND_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = BACKEND_ROOT / "data"
UPLOADS_ROOT = DATA_DIR / "uploads" / "demo"

# Magic bytes -> document kind. WebP is checked separately (RIFF....WEBP).
_MAGIC = {
    b"%PDF": "pdf",
    b"\xff\xd8\xff": "jpeg",
    b"\x89PNG\r\n\x1a\n": "png",
}

_CONTENT_TYPE = {
    "pdf": "application/pdf",
    "jpeg": "image/jpeg",
    "png": "image/png",
    "webp": "image/webp",
}

_EXT = {
    "pdf": ".pdf",
    "jpeg": ".jpg",
    "png": ".png",
    "webp": ".webp",
}


class DocumentError(ValueError):
    """Raised for rejected uploads (encrypted / corrupt PDF)."""


def detect_type(head: bytes) -> Optional[str]:
    """Return the document kind for magic bytes, or ``None`` when unknown."""
    for magic, kind in _MAGIC.items():
        if head.startswith(magic):
            return kind
    if head[:4] == b"RIFF" and head[8:12] == b"WEBP":
        return "webp"
    return None


def content_type_for(kind: str) -> str:
    return _CONTENT_TYPE[kind]


def extract_pdf_pages(path: str | Path):
    """Return ``(page_count, pages)`` for the PDF at ``path``, raising
    ``DocumentError`` when encrypted or corrupt."""
    try:
        doc = pymupdf.open(str(path))
    except Exception as exc:  # corrupt / unreadable PDF
        raise DocumentError(f"corrupt PDF: {exc}") from exc
    try:
        if doc.needs_pass:
            raise DocumentError("encrypted PDF")
        pages = []
        for index in range(doc.page_count):
            page = doc[index]
            text = page.get_text()
            pages.append(
                {"page": index + 1, "text": text, "has_text": bool(text.strip())}
            )
        return doc.page_count, pages
    finally:
        doc.close()


def store_upload(data: bytes, filename: str, kind: str) -> dict:
    """Persist an upload and return the response payload."""
    document_id = uuid.uuid4().hex[:12]
    folder = UPLOADS_ROOT / document_id
    folder.mkdir(parents=True, exist_ok=True)

    ext = _EXT[kind]
    source_path = folder / f"source{ext}"
    source_path.write_bytes(data)

    if kind == "pdf":
        page_count, pages = extract_pdf_pages(source_path)
    else:
        page_count = 1
        pages = [{"page": 1, "text": "", "has_text": False}]

    # Public-facing doc_type collapses image kinds to "image"; kind is kept
    # for storage/file naming and content-type negotiation.
    doc_type = "pdf" if kind == "pdf" else "image"
    payload = {
        "filename": filename,
        "doc_type": doc_type,
        "page_count": page_count,
        "pages": pages,
    }
    (folder / "pages.json").write_text(
        json.dumps(payload, ensure_ascii=False), encoding="utf-8"
    )

    return {"document_id": document_id, **payload}


def resolve_source(document_id: str):
    """Return ``(source_path, content_type)`` for a stored upload, or None."""
    if not re.fullmatch(r"[0-9a-f]{12}", document_id):
        return None
    folder = UPLOADS_ROOT / document_id
    if not folder.is_dir():
        return None
    for candidate in folder.iterdir():
        if candidate.is_file() and candidate.name.startswith("source."):
            ext = candidate.suffix.lstrip(".")
            kind = {"pdf": "pdf", "jpg": "jpeg", "jpeg": "jpeg",
                    "png": "png", "webp": "webp"}.get(ext)
            if kind:
                return candidate, content_type_for(kind)
    return None
