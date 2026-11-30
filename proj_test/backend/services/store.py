import secrets
import shutil
import sqlite3
import time
from contextlib import contextmanager

from fastapi import HTTPException
import config

COOKIE = "notelyzer_session"


def uploads():
    return config.DATA / "uploads" / "demo"


@contextmanager
def transaction():
    config.DATA.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(config.DATA / "sessions.sqlite", timeout=15)
    db.row_factory = sqlite3.Row
    try:
        db.execute("BEGIN IMMEDIATE")
        yield db
        db.commit()
    finally:
        db.close()


def initialize():
    uploads().mkdir(parents=True, exist_ok=True)
    with transaction() as db:
        db.execute("CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, storage INTEGER DEFAULT 0, google INTEGER DEFAULT 0, touched REAL)")
        db.execute("CREATE TABLE IF NOT EXISTS docs (id TEXT PRIMARY KEY, owner TEXT, touched REAL)")
    sweep()


def drop(db, doc):
    db.execute("DELETE FROM docs WHERE id=?", (doc,))
    folder = uploads() / doc
    if folder.exists():
        shutil.rmtree(folder)


def sweep():
    cutoff = time.time() - config.IDLE
    with transaction() as db:
        for row in db.execute("SELECT id FROM docs WHERE touched < ?", (cutoff,)).fetchall():
            drop(db, row["id"])
        db.execute("DELETE FROM sessions WHERE touched < ?", (cutoff,))
        bound = {row["id"] for row in db.execute("SELECT id FROM docs")}
        for folder in uploads().iterdir():
            if folder.is_dir() and folder.name not in bound and folder.stat().st_mtime < cutoff:
                shutil.rmtree(folder)


def session(db, request, response=None):
    now = time.time()
    sid = request.cookies.get(COOKIE, "")
    row = db.execute("SELECT * FROM sessions WHERE id=? AND touched>=?", (sid, now-config.IDLE)).fetchone()
    if not row:
        if response is None:
            return None
        sid = secrets.token_urlsafe(32)
        db.execute("INSERT INTO sessions(id,touched) VALUES(?,?)", (sid, now))
        response.set_cookie(COOKIE, sid, httponly=True, secure=request.url.scheme == "https", samesite="lax")
        row = db.execute("SELECT * FROM sessions WHERE id=?", (sid,)).fetchone()
    db.execute("UPDATE sessions SET touched=? WHERE id=?", (now, sid))
    return row


def grant(db, request, provider):
    row = session(db, request)
    if not row or not row[provider]:
        raise HTTPException(403, f"Enable {provider} consent to continue.")
    return row["id"]


def owned(db, request, doc):
    row = session(db, request)
    now = time.time()
    if not row or not db.execute("UPDATE docs SET touched=? WHERE id=? AND owner=? AND touched>=?",
                                 (now, doc, row["id"], now-config.IDLE)).rowcount:
        raise HTTPException(404, "Document unavailable")

