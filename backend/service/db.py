"""Small stdlib SQLite layer with transactional, per-operation connections."""
from contextlib import contextmanager
from pathlib import Path
import sqlite3

from config import settings


_SCHEMA = """
CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    storage_consent INTEGER NOT NULL DEFAULT 0,
    google_consent INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    last_seen_at REAL NOT NULL,
    expires_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    session_id TEXT,
    filename TEXT NOT NULL,
    doc_type TEXT NOT NULL,
    page_count INTEGER NOT NULL,
    source_mime TEXT NOT NULL,
    source_size INTEGER NOT NULL,
    source_sha256 TEXT NOT NULL,
    created_at REAL NOT NULL,
    last_access_at REAL NOT NULL,
    expires_at REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'active'
);
CREATE INDEX IF NOT EXISTS idx_documents_session ON documents(session_id);
CREATE INDEX IF NOT EXISTS idx_documents_expiry ON documents(expires_at, status);

CREATE TABLE IF NOT EXISTS document_pages (
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page_number INTEGER NOT NULL,
    text TEXT NOT NULL,
    has_text INTEGER NOT NULL,
    PRIMARY KEY (document_id, page_number)
);

CREATE TABLE IF NOT EXISTS document_chunks (
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    chunk_index INTEGER NOT NULL,
    data BLOB NOT NULL,
    size INTEGER NOT NULL,
    PRIMARY KEY (document_id, chunk_index)
);

CREATE TABLE IF NOT EXISTS tutor_turns (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    session_id TEXT,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    request_key TEXT UNIQUE,
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tutor_turns_history
    ON tutor_turns(document_id, session_id, id);

CREATE TABLE IF NOT EXISTS usage_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts REAL NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER,
    output_tokens INTEGER,
    cost_usd REAL
);

CREATE TABLE IF NOT EXISTS term_hints (
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    turn_id INTEGER,
    term TEXT NOT NULL,
    created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS migration_sources (
    name TEXT PRIMARY KEY,
    completed_at REAL NOT NULL
);
"""
_initialized: set[Path] = set()


def _database_path() -> Path:
    path = Path(settings.DATABASE_PATH)
    path.parent.mkdir(parents=True, exist_ok=True)
    return path


@contextmanager
def transaction():
    """Yield a connection that commits on success and rolls back on error."""
    path = _database_path()
    connection = sqlite3.connect(
        path,
        timeout=settings.DB_BUSY_TIMEOUT_MS / 1000,
        isolation_level=None,
    )
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys = ON")
    connection.execute(f"PRAGMA busy_timeout = {int(settings.DB_BUSY_TIMEOUT_MS)}")
    connection.execute("PRAGMA journal_mode = WAL")
    try:
        if path not in _initialized:
            connection.executescript(_SCHEMA)
            _initialized.add(path)
        connection.execute("BEGIN IMMEDIATE")
        yield connection
        connection.commit()
    except Exception:
        connection.rollback()
        raise
    finally:
        connection.close()


def migration_complete(name):
    with transaction() as connection:
        return connection.execute(
            "SELECT 1 FROM migration_sources WHERE name=?", (name,)
        ).fetchone() is not None


def mark_migration_complete(name):
    import time
    with transaction() as connection:
        connection.execute(
            "INSERT OR REPLACE INTO migration_sources(name, completed_at) VALUES (?, ?)",
            (name, time.time()),
        )
