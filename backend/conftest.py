"""Shared test fixtures for isolated SQLite state."""
import pytest

from app import app
from config import settings
from controller.auth_controller import require_user


@pytest.fixture(autouse=True)
def isolated_sqlite_database(tmp_path, monkeypatch):
    """Give every test its own database without touching runtime data."""
    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "notelyzer-test.db")
    yield


@pytest.fixture(autouse=True)
def authenticated_legacy_routes():
    """Keep existing business-route tests focused on their original behavior.

    tests/test_auth.py clears this override to exercise the real dependency.
    """
    app.dependency_overrides[require_user] = lambda: {
        "id": "test-user",
        "email": "test@example.com",
    }
    yield
    app.dependency_overrides.clear()
