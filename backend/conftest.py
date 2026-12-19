"""Shared test fixtures for isolated SQLite state."""
import pytest

from app import app
from config import settings
from controller.auth_controller import require_user
from service import document_repository


@pytest.fixture(autouse=True)
def isolated_sqlite_database(tmp_path, monkeypatch):
    """Give every test its own database without touching runtime data."""
    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "notelyzer-test.db")
    yield


@pytest.fixture(autouse=True)
def authenticated_user_id():
    """Share the route's identity with fixtures. Auth tests clear this override."""
    user = {"id": "test-user", "email": "test@example.com"}
    app.dependency_overrides[require_user] = lambda: user
    yield user["id"]
    app.dependency_overrides.clear()


@pytest.fixture
def make_document(authenticated_user_id):
    """Store extracted page text for an authenticated request in the test database."""
    def create(texts, *, document_id="0123456789ab"):
        payload = {
            "filename": "study.pdf",
            "doc_type": "pdf",
            "page_count": len(texts),
            "pages": [
                {"page": number, "text": text, "has_text": bool(text.strip())}
                for number, text in enumerate(texts, 1)
            ],
        }
        document_repository.create_document(
            document_id, payload, b"source", "application/pdf",
            user_id=authenticated_user_id, persistent=True,
        )
        return document_id

    return create
