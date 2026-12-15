"""SQLite persistence for document metadata, source bytes, history, and usage."""
import hashlib
import time

from config import settings
from service import db


def _insert_pages(connection, document_id, pages):
    connection.executemany(
        "INSERT INTO document_pages(document_id, page_number, text, has_text) VALUES (?, ?, ?, ?)",
        [(document_id, page["page"], page["text"], int(page["has_text"])) for page in pages],
    )


def _insert_chunks(connection, document_id, source_bytes):
    chunk_size = settings.DB_CHUNK_SIZE_BYTES
    chunks = [
        (document_id, index, source_bytes[offset:offset + chunk_size], len(source_bytes[offset:offset + chunk_size]))
        for index, offset in enumerate(range(0, len(source_bytes), chunk_size))
    ]
    connection.executemany(
        "INSERT INTO document_chunks(document_id, chunk_index, data, size) VALUES (?, ?, ?, ?)",
        chunks,
    )


def create_document(document_id, payload, source_bytes, source_mime, session_id=None):
    """Store one document, its extracted pages, and original bytes atomically."""
    pages = payload["pages"]
    if payload["page_count"] != len(pages):
        raise ValueError("page_count does not match extracted pages")
    for number, page in enumerate(pages, 1):
        if page["page"] != number or not isinstance(page["text"], str):
            raise ValueError("Invalid extracted page")
    now = time.time()
    with db.transaction() as connection:
        connection.execute(
            """INSERT INTO documents(
                id, session_id, filename, doc_type, page_count, source_mime,
                source_size, source_sha256, created_at, last_access_at, expires_at, status
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')""",
            (
                document_id, session_id, payload["filename"], payload["doc_type"],
                payload["page_count"], source_mime, len(source_bytes),
                hashlib.sha256(source_bytes).hexdigest(), now, now, now + 3600,
            ),
        )
        _insert_pages(connection, document_id, pages)
        _insert_chunks(connection, document_id, source_bytes)


def ensure_document(document_id, payload, source_bytes=b"", source_mime="application/octet-stream", session_id=None):
    """Create a metadata-only row for a legacy sidecar when one is absent."""
    with db.transaction() as connection:
        existing = connection.execute("SELECT 1 FROM documents WHERE id=?", (document_id,)).fetchone()
    if existing:
        return
    create_document(document_id, payload, source_bytes, source_mime, session_id)


def _touch(connection, document_id):
    now = time.time()
    connection.execute(
        "UPDATE documents SET last_access_at=?, expires_at=? WHERE id=?",
        (now, now + 3600, document_id),
    )


def load_document(document_id, max_bytes=None):
    with db.transaction() as connection:
        row = connection.execute(
            "SELECT * FROM documents WHERE id=? AND status='active'", (document_id,)
        ).fetchone()
        if row is None:
            raise FileNotFoundError
        pages = connection.execute(
            "SELECT page_number, text, has_text FROM document_pages WHERE document_id=? ORDER BY page_number",
            (document_id,),
        ).fetchall()
        _touch(connection, document_id)
    if max_bytes is not None and sum(len(page["text"].encode("utf-8")) for page in pages) > max_bytes:
        raise ValueError("Extracted pages exceed the lookup size limit")
    return {
        "document_id": document_id,
        "filename": row["filename"],
        "doc_type": row["doc_type"],
        "page_count": row["page_count"],
        "pages": [
            {"page": page["page_number"], "text": page["text"], "has_text": bool(page["has_text"])}
            for page in pages
        ],
    }


def source_metadata(document_id):
    with db.transaction() as connection:
        row = connection.execute(
            "SELECT source_mime, source_size FROM documents WHERE id=? AND status='active' AND source_size>0",
            (document_id,),
        ).fetchone()
    if row is None:
        return None
    with db.transaction() as connection:
        _touch(connection, document_id)
    return row["source_mime"], row["source_size"]


def iter_source_chunks(document_id):
    """Yield original bytes in order without fetching the entire source at once."""
    with db.transaction() as connection:
        rows = connection.execute(
            "SELECT data FROM document_chunks WHERE document_id=? ORDER BY chunk_index",
            (document_id,),
        ).fetchall()
        for row in rows:
            yield row["data"]


def delete_document(document_id):
    with db.transaction() as connection:
        connection.execute("DELETE FROM documents WHERE id=?", (document_id,))


def sweep_expired():
    with db.transaction() as connection:
        cursor = connection.execute("DELETE FROM documents WHERE expires_at <= ?", (time.time(),))
    return cursor.rowcount


def append_turn(document_id, role, content, session_id=None, request_key=None):
    with db.transaction() as connection:
        connection.execute(
            "INSERT INTO tutor_turns(document_id, session_id, role, content, request_key, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            (document_id, session_id, role, content, request_key, time.time()),
        )
        keep = settings.HISTORY_TURNS * 2
        connection.execute(
            """DELETE FROM tutor_turns
            WHERE document_id=? AND session_id IS ? AND id NOT IN (
                SELECT id FROM tutor_turns
                WHERE document_id=? AND session_id IS ?
                ORDER BY id DESC LIMIT ?
            )""",
            (document_id, session_id, document_id, session_id, keep),
        )


def get_history(document_id, session_id=None, limit=12):
    with db.transaction() as connection:
        rows = connection.execute(
            "SELECT role, content FROM tutor_turns WHERE document_id=? AND session_id IS ? "
            "ORDER BY id DESC LIMIT ?",
            (document_id, session_id, limit),
        ).fetchall()
    return [{"role": row["role"], "content": row["content"]} for row in reversed(rows)]


def clear_history(document_id):
    with db.transaction() as connection:
        connection.execute("DELETE FROM tutor_turns WHERE document_id=?", (document_id,))


def record_usage(usage):
    with db.transaction() as connection:
        connection.execute(
            "INSERT INTO usage_logs(ts, model, input_tokens, output_tokens, cost_usd) VALUES (?, ?, ?, ?, ?)",
            (
                usage.get("ts") or time.time(), usage.get("model"), usage.get("input_tokens"),
                usage.get("output_tokens"), usage.get("cost_usd"),
            ),
        )


def usage_summary():
    with db.transaction() as connection:
        row = connection.execute(
            "SELECT COUNT(*) AS requests, COALESCE(SUM(input_tokens), 0) AS input_total, "
            "COALESCE(SUM(output_tokens), 0) AS output_total, "
            "COALESCE(SUM(cost_usd), 0) AS cost_total, COUNT(cost_usd) AS priced "
            "FROM usage_logs"
        ).fetchone()
    return {
        "requests": row["requests"],
        "total_input_tokens": int(row["input_total"]),
        "total_output_tokens": int(row["output_total"]),
        "estimated_cost_usd": row["cost_total"] if row["priced"] else None,
    }
