"""Small stdlib SQLite layer with transactional, per-operation connections."""
from contextlib import contextmanager
from pathlib import Path
import sqlite3
import time

from config import settings


_SCHEMA = """
CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    created_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    storage_consent INTEGER NOT NULL DEFAULT 0,
    google_consent INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    last_seen_at REAL NOT NULL,
    expires_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
    id TEXT PRIMARY KEY,
    user_id TEXT,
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
    persistent INTEGER NOT NULL DEFAULT 0,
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
    user_id TEXT,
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

CREATE TABLE IF NOT EXISTS document_memory (
    document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
    summary TEXT NOT NULL,
    turn_count INTEGER NOT NULL DEFAULT 0,
    updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS migration_sources (
    name TEXT PRIMARY KEY,
    completed_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS docs_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    is_enabled INTEGER NOT NULL DEFAULT 1,
    visible_from TEXT,
    visible_until TEXT,
    product_tagline TEXT NOT NULL DEFAULT '',
    updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS docs_sections (
    slug TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS docs_team (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '',
    avatar_blob BLOB,
    avatar_mime TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS docs_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    summary TEXT NOT NULL,
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_docs_events_created ON docs_events(created_at DESC);

CREATE TABLE IF NOT EXISTS whiteboard_pages (
    id TEXT PRIMARY KEY,
    document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    page_index INTEGER NOT NULL,
    source_page INTEGER NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    prompt TEXT NOT NULL,
    notes_md TEXT NOT NULL DEFAULT '',
    diagram_svg TEXT NOT NULL DEFAULT '',
    sections_json TEXT NOT NULL DEFAULT '',
    image_blob BLOB,
    image_mime TEXT,
    created_at REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_whiteboard_doc ON whiteboard_pages(document_id, page_index);
"""
_initialized: set[Path] = set()


def _table_columns(connection, table):
    return {
        row["name"]
        for row in connection.execute(f"PRAGMA table_info({table})")
    }


def _upgrade_auth_schema(connection):
    """Add account and document ownership to older databases."""
    if "user_id" not in _table_columns(connection, "sessions"):
        connection.execute("ALTER TABLE sessions ADD COLUMN user_id TEXT")

    document_columns = _table_columns(connection, "documents")
    if "user_id" not in document_columns:
        connection.execute("ALTER TABLE documents ADD COLUMN user_id TEXT")
    if "persistent" not in document_columns:
        connection.execute(
            "ALTER TABLE documents ADD COLUMN persistent INTEGER NOT NULL DEFAULT 0"
        )
    if "user_id" not in _table_columns(connection, "usage_logs"):
        connection.execute("ALTER TABLE usage_logs ADD COLUMN user_id TEXT")

    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_documents_user_current "
        "ON documents(user_id, status, persistent, created_at)"
    )
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_usage_user ON usage_logs(user_id)"
    )
    connection.execute(
        """CREATE TABLE IF NOT EXISTS document_memory (
            document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
            summary TEXT NOT NULL,
            turn_count INTEGER NOT NULL DEFAULT 0,
            updated_at REAL NOT NULL
        )"""
    )
    connection.execute(
        """CREATE TABLE IF NOT EXISTS docs_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            is_enabled INTEGER NOT NULL DEFAULT 1,
            visible_from TEXT,
            visible_until TEXT,
            product_tagline TEXT NOT NULL DEFAULT '',
            updated_at REAL NOT NULL
        )"""
    )
    connection.execute(
        """CREATE TABLE IF NOT EXISTS docs_sections (
            slug TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            subtitle TEXT NOT NULL DEFAULT '',
            body TEXT NOT NULL,
            sort_order INTEGER NOT NULL DEFAULT 0,
            updated_at REAL NOT NULL
        )"""
    )
    connection.execute(
        """CREATE TABLE IF NOT EXISTS docs_team (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            role TEXT NOT NULL,
            email TEXT NOT NULL DEFAULT '',
            bio TEXT NOT NULL DEFAULT '',
            avatar_blob BLOB,
            avatar_mime TEXT,
            sort_order INTEGER NOT NULL DEFAULT 0,
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL
        )"""
    )
    connection.execute(
        """CREATE TABLE IF NOT EXISTS docs_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            event_type TEXT NOT NULL,
            summary TEXT NOT NULL,
            created_at REAL NOT NULL
        )"""
    )
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_docs_events_created ON docs_events(created_at DESC)"
    )
    connection.execute(
        """CREATE TABLE IF NOT EXISTS whiteboard_pages (
            id TEXT PRIMARY KEY,
            document_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            page_index INTEGER NOT NULL,
            source_page INTEGER NOT NULL,
            title TEXT NOT NULL DEFAULT '',
            prompt TEXT NOT NULL,
            notes_md TEXT NOT NULL DEFAULT '',
            diagram_svg TEXT NOT NULL DEFAULT '',
            sections_json TEXT NOT NULL DEFAULT '',
            image_blob BLOB,
            image_mime TEXT,
            created_at REAL NOT NULL
        )"""
    )
    if "sections_json" not in _table_columns(connection, "whiteboard_pages"):
        connection.execute(
            "ALTER TABLE whiteboard_pages ADD COLUMN sections_json TEXT NOT NULL DEFAULT ''"
        )
    connection.execute(
        "CREATE INDEX IF NOT EXISTS idx_whiteboard_doc ON whiteboard_pages(document_id, page_index)"
    )

    if not claim_migration(connection, "schema:document-ownership-v1"):
        return
    accounts = connection.execute("SELECT id FROM users LIMIT 2").fetchall()
    if len(accounts) == 1:
        user_id = accounts[0]["id"]
        connection.execute(
            "UPDATE documents SET user_id=?, persistent=1 "
            "WHERE user_id IS NULL AND status='active'",
            (user_id,),
        )
        connection.execute(
            "UPDATE usage_logs SET user_id=? WHERE user_id IS NULL",
            (user_id,),
        )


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
            connection.executescript("BEGIN IMMEDIATE;\n" + _SCHEMA)
            _upgrade_auth_schema(connection)
            connection.commit()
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
    path = Path(settings.DATABASE_PATH).resolve()
    if not path.is_file():
        return False
    connection = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)
    try:
        exists = connection.execute(
            "SELECT 1 FROM sqlite_master WHERE type='table' AND name='migration_sources'"
        ).fetchone()
        return exists is not None and connection.execute(
            "SELECT 1 FROM migration_sources WHERE name=?", (name,)
        ).fetchone() is not None
    finally:
        connection.close()


def claim_migration(connection, name):
    """Reserve a one-time migration in the transaction that also applies it."""
    return connection.execute(
        "INSERT OR IGNORE INTO migration_sources(name, completed_at) VALUES (?, ?)",
        (name, time.time()),
    ).rowcount == 1
