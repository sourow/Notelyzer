"""Tests for Task 2: upload, type detection, page extraction."""
from __future__ import annotations

from io import BytesIO

import pymupdf
import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app import app
from config import settings
from service import document_service


def _pdf_bytes(num_pages: int = 2) -> bytes:
    doc = pymupdf.open()
    for index in range(num_pages):
        page = doc.new_page()
        page.insert_text((72, 72), f"Hello page {index + 1}")
    buf = doc.write()
    doc.close()
    return buf


def _encrypted_pdf_bytes() -> bytes:
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((72, 72), "secret")
    buf = doc.write(
        encryption=pymupdf.PDF_ENCRYPT_AES_256, user_pw="x", owner_pw="x"
    )
    doc.close()
    return buf


def _png_bytes() -> bytes:
    buffer = BytesIO()
    Image.new("RGB", (16, 16), "white").save(buffer, format="PNG")
    return buffer.getvalue()


def test_upload_png_returns_image_doc_type():
    client = TestClient(app)
    r = client.post(
        "/api/documents/upload",
        files={"file": ("image.png", _png_bytes(), "image/png")},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["doc_type"] == "image"
    assert body["page_count"] == 1
    assert body["pages"][0] == {"page": 1, "text": "", "has_text": False}


def test_upload_pdf_ok():
    client = TestClient(app)
    r = client.post(
        "/api/documents/upload",
        files={"file": ("report.pdf", _pdf_bytes(), "application/pdf")},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["doc_type"] == "pdf"
    assert body["page_count"] == 2
    assert body["filename"] == "report.pdf"
    assert body["pages"][0]["page"] == 1
    assert body["pages"][0]["has_text"] is True
    assert body["pages"][0]["text"].strip() == "Hello page 1"
    assert set(body) == {"document_id", "doc_type", "page_count", "pages", "filename"}


@pytest.mark.parametrize("filename, data, mime_type", [
    ("encrypted.pdf", _encrypted_pdf_bytes(), "application/pdf"),
    ("corrupt.pdf", b"%PDF-1.7\ninvalid", "application/pdf"),
    ("corrupt.png", b"\x89PNG\r\n\x1a\ninvalid", "image/png"),
])
def test_unreadable_upload_rejected_without_storage(monkeypatch, tmp_path, filename, data, mime_type):
    root = tmp_path / "uploads"
    monkeypatch.setattr(document_service, "UPLOADS_ROOT", root)
    client = TestClient(app)
    r = client.post(
        "/api/documents/upload",
        files={"file": (filename, data, mime_type)},
    )
    assert r.status_code == 400, r.text
    assert not root.exists()


def test_unsupported_type_rejected():
    client = TestClient(app)
    r = client.post(
        "/api/documents/upload",
        files={"file": ("image.gif", b"GIF89a" + b"junk", "image/gif")},
    )
    assert r.status_code == 415, r.text
    detail = r.json()["detail"]
    for name in ("PDF", "JPEG", "PNG", "WEBP"):
        assert name in detail, detail


def test_unicode_filename_ok():
    client = TestClient(app)
    r = client.post(
        "/api/documents/upload",
        files={"file": ("lec-সাল-১.pdf", _pdf_bytes(), "application/pdf")},
    )
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["filename"] == "lec-সাল-১.pdf"
    assert body["doc_type"] == "pdf"


def test_file_served():
    client = TestClient(app)
    r = client.post(
        "/api/documents/upload",
        files={"file": ("report.pdf", _pdf_bytes(), "application/pdf")},
    )
    document_id = r.json()["document_id"]
    r = client.get(f"/api/documents/{document_id}/file")
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "application/pdf"
    assert r.content.startswith(b"%PDF")


def test_oversize_rejected(monkeypatch):
    monkeypatch.setattr(settings, "MAX_UPLOAD_MB", 1)
    limit = 1 * 1024 * 1024
    client = TestClient(app)
    r = client.post(
        "/api/documents/upload",
        files={"file": ("big.pdf", b"\x00" * (limit + 1), "application/pdf")},
    )
    assert r.status_code == 413, r.text
