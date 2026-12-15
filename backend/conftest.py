"""Shared test fixtures for isolated SQLite state."""
import pytest

from config import settings


@pytest.fixture(autouse=True)
def isolated_sqlite_database(tmp_path, monkeypatch):
    """Give every test its own database without touching runtime data."""
    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "notelyzer-test.db")
    yield
