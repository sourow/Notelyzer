"""Document upload, type detection, and page extraction (Task 2).

Magic-byte detection and PDF page text extraction via PyMuPDF. Uploads are
stored under ``data/uploads/demo/{document_id}/`` with a ``source.<ext>``
file and a ``pages.json`` sidecar.
"""
from __future__ import annotations

import json
import re
import uuid
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Optional

import pymupdf
from PIL import Image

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
    """Raised for unreadable or encrypted uploads."""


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


def extract_pdf_pages(data: bytes):
    """Extract page text from the upload before writing it to disk."""
    try:
        with pymupdf.open(stream=data, filetype="pdf") as doc:
            if doc.needs_pass:
                raise DocumentError("encrypted PDF")
            if not doc.page_count:
                raise DocumentError("PDF has no pages")
            pages = []
            for index, page in enumerate(doc, start=1):
                text = page.get_text()
                pages.append({"page": index, "text": text, "has_text": bool(text.strip())})
            return doc.page_count, pages
    except DocumentError:
        raise
    except (RuntimeError, ValueError) as exc:
        raise DocumentError("corrupt PDF") from exc


def store_upload(data: bytes, filename: str, kind: str) -> dict:
    """Persist an upload and return the response payload."""
    if kind == "pdf":
        page_count, pages = extract_pdf_pages(data)
    else:
        try:
            with Image.open(BytesIO(data), formats=[kind.upper()]) as image:
                image.verify()
        except (OSError, SyntaxError, ValueError, Image.DecompressionBombError) as exc:
            raise DocumentError("corrupt or unreadable image") from exc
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
    document_id = uuid.uuid4().hex[:12]
    UPLOADS_ROOT.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(prefix=".upload-", dir=UPLOADS_ROOT) as pending:
        folder = Path(pending)
        (folder / f"source{_EXT[kind]}").write_bytes(data)
        (folder / "pages.json").write_text(
            json.dumps(payload, ensure_ascii=False), encoding="utf-8"
        )
        # A document ID becomes readable only after both files are present.
        folder.rename(UPLOADS_ROOT / document_id)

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
