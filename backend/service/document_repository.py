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


def _store_document(connection, document_id, payload, source_bytes, source_mime, session_id, user_id, persistent):
    pages = payload["pages"]
    if payload["page_count"] != len(pages):
        raise ValueError("page_count does not match extracted pages")
    for number, page in enumerate(pages, 1):
        if page["page"] != number or not isinstance(page["text"], str):
            raise ValueError("Invalid extracted page")
    now = time.time()
    connection.execute(
        """INSERT INTO documents(
            id, user_id, session_id, filename, doc_type, page_count, source_mime,
            source_size, source_sha256, created_at, last_access_at, expires_at,
            persistent, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')""",
        (
            document_id, user_id, session_id, payload["filename"], payload["doc_type"],
            payload["page_count"], source_mime, len(source_bytes),
            hashlib.sha256(source_bytes).hexdigest(), now, now, now + 3600,
            int(persistent),
        ),
    )
    _insert_pages(connection, document_id, pages)
    _insert_chunks(connection, document_id, source_bytes)


def create_document(document_id, payload, source_bytes, source_mime, session_id=None, *, user_id, persistent=False):
    """Store one owned document, its pages, and original bytes atomically."""
    with db.transaction() as connection:
        _store_document(connection, document_id, payload, source_bytes, source_mime, session_id, user_id, persistent)


def import_document(document_id, payload, source_bytes, source_mime, *, user_id):
    """Import once, marking completion in the same transaction as the source bytes."""
    key = f"document:{document_id}"
    with db.transaction() as connection:
        if not db.claim_migration(connection, key):
            return False
        existing = connection.execute("SELECT user_id FROM documents WHERE id=?", (document_id,)).fetchone()
        if existing is not None:
            if existing["user_id"] != user_id:
                raise ValueError(f"Document {document_id} already exists with a different owner")
            return False
        _store_document(connection, document_id, payload, source_bytes, source_mime, None, user_id, True)
        return True


def _touch(connection, document_id):
    now = time.time()
    connection.execute(
        "UPDATE documents SET last_access_at=?, "
        "expires_at=CASE WHEN persistent=1 THEN expires_at ELSE ? END WHERE id=?",
        (now, now + 3600, document_id),
    )


def load_document(document_id, max_bytes=None, *, user_id):
    with db.transaction() as connection:
        row = connection.execute(
            "SELECT * FROM documents WHERE id=? AND user_id=? AND status='active'",
            (document_id, user_id),
        ).fetchone()
        if row is None:
            raise FileNotFoundError
        return _document_payload(connection, row, max_bytes)


def document_exists(document_id, *, user_id):
    """Return True when the document is owned by user_id and active."""
    with db.transaction() as connection:
        row = connection.execute(
            "SELECT 1 FROM documents WHERE id=? AND user_id=? AND status='active'",
            (document_id, user_id),
        ).fetchone()
    return row is not None


def list_documents(*, user_id):
    """List owned active persistent study sessions with memory status."""
    with db.transaction() as connection:
        rows = connection.execute(
            """SELECT d.id, d.filename, d.doc_type, d.page_count,
                      d.created_at, d.last_access_at,
                      m.turn_count AS memory_turn_count,
                      m.updated_at AS memory_updated_at,
                      (m.summary IS NOT NULL AND length(trim(m.summary)) > 0) AS has_memory
               FROM documents d
               LEFT JOIN document_memory m ON m.document_id = d.id
               WHERE d.user_id = ? AND d.persistent = 1 AND d.status = 'active'
               ORDER BY d.last_access_at DESC, d.created_at DESC, d.rowid DESC""",
            (user_id,),
        ).fetchall()
    return [
        {
            "document_id": row["id"],
            "filename": row["filename"],
            "doc_type": row["doc_type"],
            "page_count": int(row["page_count"]),
            "created_at": float(row["created_at"]),
            "last_access_at": float(row["last_access_at"]),
            "has_memory": bool(row["has_memory"]),
            "memory_turn_count": int(row["memory_turn_count"] or 0),
            "memory_updated_at": (
                float(row["memory_updated_at"])
                if row["memory_updated_at"] is not None
                else None
            ),
        }
        for row in rows
    ]


def current_document(*, user_id):
    with db.transaction() as connection:
        row = connection.execute(
            "SELECT * FROM documents WHERE user_id=? AND persistent=1 AND status='active' "
            "ORDER BY last_access_at DESC, created_at DESC, rowid DESC LIMIT 1", (user_id,),
        ).fetchone()
        return _document_payload(connection, row) if row is not None else None


def _document_payload(connection, row, max_bytes=None):
    document_id = row["id"]
    if max_bytes is not None:
        byte_count = connection.execute(
            "SELECT sum(length(CAST(text AS BLOB))) FROM document_pages WHERE document_id=?",
            (document_id,),
        ).fetchone()[0]
        if (byte_count or 0) > max_bytes:
            raise ValueError("Extracted pages exceed the lookup size limit")
    pages = connection.execute(
        "SELECT page_number, text, has_text FROM document_pages WHERE document_id=? ORDER BY page_number",
        (document_id,),
    ).fetchall()
    _touch(connection, document_id)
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


def source_metadata(document_id, *, user_id):
    with db.transaction() as connection:
        row = connection.execute(
            "SELECT source_mime, source_size FROM documents "
            "WHERE id=? AND user_id=? AND status='active' AND source_size>0",
            (document_id, user_id),
        ).fetchone()
        if row is None:
            return None
        _touch(connection, document_id)
    return row["source_mime"], row["source_size"]


def iter_source_chunks(document_id, *, user_id):
    """Yield original bytes only after verifying the parent document owner."""
    with db.transaction() as connection:
        owned = connection.execute(
            "SELECT 1 FROM documents WHERE id=? AND user_id=? AND status='active'",
            (document_id, user_id),
        ).fetchone()
        if owned is None:
            return
        rows = connection.execute(
            "SELECT data FROM document_chunks WHERE document_id=? ORDER BY chunk_index",
            (document_id,),
        ).fetchall()
    for row in rows:
        yield row["data"]


def delete_document(document_id, *, user_id):
    with db.transaction() as connection:
        connection.execute(
            "DELETE FROM documents WHERE id=? AND user_id=?",
            (document_id, user_id),
        )


def sweep_expired():
    with db.transaction() as connection:
        cursor = connection.execute(
            "DELETE FROM documents WHERE persistent=0 AND expires_at <= ?",
            (time.time(),),
        )
    return cursor.rowcount


def append_turn(document_id, role, content, session_id=None, request_key=None, *, user_id):
    _append_turns(document_id, [(role, content, request_key)], session_id, user_id)


def append_exchange(document_id, question, answer, *, user_id):
    _append_turns(document_id, [("user", question, None), ("assistant", answer, None)], None, user_id)


def _append_turns(document_id, turns, session_id, user_id):
    with db.transaction() as connection:
        owned = connection.execute(
            "SELECT 1 FROM documents WHERE id=? AND user_id=? AND status='active'",
            (document_id, user_id),
        ).fetchone()
        if owned is None:
            raise FileNotFoundError
        now = time.time()
        connection.executemany(
            "INSERT INTO tutor_turns(document_id, session_id, role, content, request_key, created_at) "
            "VALUES (?, ?, ?, ?, ?, ?)",
            [(document_id, session_id, role, content, key, now) for role, content, key in turns],
        )
        keep = max(settings.HISTORY_TURNS * 2, 40)
        connection.execute(
            """DELETE FROM tutor_turns
            WHERE document_id=? AND session_id IS ? AND id NOT IN (
                SELECT id FROM tutor_turns
                WHERE document_id=? AND session_id IS ?
                ORDER BY id DESC LIMIT ?
            )""",
            (document_id, session_id, document_id, session_id, keep),
        )


def get_history(document_id, session_id=None, limit=12, *, user_id):
    with db.transaction() as connection:
        rows = connection.execute(
            "SELECT tutor_turns.role, tutor_turns.content FROM tutor_turns "
            "JOIN documents ON documents.id=tutor_turns.document_id "
            "WHERE tutor_turns.document_id=? AND documents.user_id=? "
            "AND tutor_turns.session_id IS ? ORDER BY tutor_turns.id DESC LIMIT ?",
            (document_id, user_id, session_id, limit),
        ).fetchall()
    return [{"role": row["role"], "content": row["content"]} for row in reversed(rows)]


def record_usage(usage, *, user_id):
    with db.transaction() as connection:
        _record_usage(connection, usage, user_id)


def import_usage(rows, migration_key, *, user_id):
    with db.transaction() as connection:
        if not db.claim_migration(connection, migration_key):
            return 0
        count = 0
        for usage in rows:
            _record_usage(connection, usage, user_id)
            count += 1
        return count


def _record_usage(connection, usage, user_id):
    connection.execute(
        "INSERT INTO usage_logs(user_id, ts, model, input_tokens, output_tokens, cost_usd) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (
            user_id, usage.get("ts") or time.time(), usage.get("model"),
            usage.get("input_tokens"), usage.get("output_tokens"), usage.get("cost_usd"),
        ),
    )


def usage_summary(*, user_id):
    with db.transaction() as connection:
        row = connection.execute(
            "SELECT COUNT(*) AS requests, COALESCE(SUM(input_tokens), 0) AS input_total, "
            "COALESCE(SUM(output_tokens), 0) AS output_total, "
            "COALESCE(SUM(cost_usd), 0) AS cost_total, COUNT(cost_usd) AS priced "
            "FROM usage_logs WHERE user_id=?",
            (user_id,),
        ).fetchone()
    return {
        "requests": row["requests"],
        "total_input_tokens": int(row["input_total"]),
        "total_output_tokens": int(row["output_total"]),
        "estimated_cost_usd": row["cost_total"] if row["priced"] else None,
    }


def get_memory(document_id, *, user_id):
    """Return the rolling study summary for an owned active document."""
    with db.transaction() as connection:
        owned = connection.execute(
            "SELECT filename, page_count FROM documents "
            "WHERE id=? AND user_id=? AND status='active'",
            (document_id, user_id),
        ).fetchone()
        if owned is None:
            raise FileNotFoundError
        row = connection.execute(
            "SELECT summary, turn_count, updated_at FROM document_memory WHERE document_id=?",
            (document_id,),
        ).fetchone()
    if row is None:
        return {
            "summary": None,
            "turn_count": 0,
            "updated_at": None,
            "filename": owned["filename"],
            "page_count": owned["page_count"],
        }
    return {
        "summary": row["summary"],
        "turn_count": int(row["turn_count"]),
        "updated_at": float(row["updated_at"]),
        "filename": owned["filename"],
        "page_count": owned["page_count"],
    }


def save_memory(document_id, summary, turn_count_delta, *, user_id):
    """Upsert the rolling study summary for an owned active document."""
    now = time.time()
    with db.transaction() as connection:
        owned = connection.execute(
            "SELECT 1 FROM documents WHERE id=? AND user_id=? AND status='active'",
            (document_id, user_id),
        ).fetchone()
        if owned is None:
            raise FileNotFoundError
        connection.execute(
            """INSERT INTO document_memory(document_id, summary, turn_count, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(document_id) DO UPDATE SET
                summary = excluded.summary,
                turn_count = document_memory.turn_count + excluded.turn_count,
                updated_at = excluded.updated_at""",
            (document_id, summary, int(turn_count_delta), now),
        )
        row = connection.execute(
            "SELECT summary, turn_count, updated_at FROM document_memory WHERE document_id=?",
            (document_id,),
        ).fetchone()
    return {
        "summary": row["summary"],
        "turn_count": int(row["turn_count"]),
        "updated_at": float(row["updated_at"]),
    }


def delete_memory(document_id, *, user_id):
    """Delete the rolling study summary for an owned active document."""
    with db.transaction() as connection:
        owned = connection.execute(
            "SELECT 1 FROM documents WHERE id=? AND user_id=? AND status='active'",
            (document_id, user_id),
        ).fetchone()
        if owned is None:
            raise FileNotFoundError
        connection.execute(
            "DELETE FROM document_memory WHERE document_id=?",
            (document_id,),
        )
