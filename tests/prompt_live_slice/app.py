import os
import secrets
import sqlite3
import time
from contextlib import closing
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Literal

import httpx
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

ROOT = Path(__file__).resolve().parent
DB = Path(os.environ.get("PROMPT_SLICE_DB", ROOT / "sessions.sqlite3"))
MODEL = "models/gemini-3.8-live"
COOKIE = "notelyzer_slice"
TTL = 3600
app = FastAPI(docs_url="/api/docs")


class Consent(BaseModel):
    provider: Literal["storage", "google"]
    accepted: bool


def session(request, change=None, create=False):
    sid = request.cookies.get(COOKIE, "")
    now = int(time.time())
    with closing(sqlite3.connect(DB)) as db, db:
        db.execute("CREATE TABLE IF NOT EXISTS sessions "
                   "(sid TEXT PRIMARY KEY, seen INTEGER, google INTEGER, storage INTEGER)")
        db.execute("BEGIN IMMEDIATE")
        db.execute("DELETE FROM sessions WHERE seen <= ?", (now - TTL,))
        row = db.execute("SELECT google, storage FROM sessions WHERE sid=?", (sid,)).fetchone()
        if row is None:
            if not create:
                raise HTTPException(403, "Session required")
            sid = secrets.token_urlsafe(32)
            row = (0, 0)
            db.execute("INSERT INTO sessions VALUES (?, ?, 0, 0)", (sid, now))
        choices = dict(google=bool(row[0]), storage=bool(row[1]))
        if change:
            choices[change.provider] = change.accepted
        db.execute("UPDATE sessions SET seen=?, google=?, storage=? WHERE sid=?",
                   (now, choices["google"], choices["storage"], sid))
    return sid, choices


@app.get("/api/health")
def health():
    return {"status": "ok"}


@app.post("/api/session")
def open_session(request: Request):
    sid, choices = session(request, create=True)
    response = JSONResponse({"consent": choices}, headers={"Cache-Control": "no-store"})
    response.set_cookie(COOKIE, sid, httponly=True, secure=request.url.scheme == "https",
                        samesite="lax")
    return response


@app.post("/api/session/consent")
def consent(request: Request, change: Consent):
    if request.headers.get("sec-fetch-site") == "cross-site":
        raise HTTPException(403, "Cross-site request blocked")
    _, choices = session(request, change)
    return JSONResponse({"consent": choices}, headers={"Cache-Control": "no-store"})


def require_google(request):
    if not session(request)[1]["google"]:
        raise HTTPException(403, "Google consent required")


@app.post("/api/voice/live-token")
async def token(request: Request):
    if request.headers.get("sec-fetch-site") == "cross-site":
        raise HTTPException(403, "Cross-site request blocked")
    require_google(request)
    key = os.environ.get("GEMINI_API_KEY")
    if not key:
        raise HTTPException(503, "Google Live is unavailable")
    now = datetime.now(timezone.utc)
    setup = {
        "model": MODEL,
        "generationConfig": {"responseModalities": ["AUDIO"]},
        "inputAudioTranscription": {},
        "outputAudioTranscription": {},
        "contextWindowCompression": {"slidingWindow": {}},
        "systemInstruction": {"parts": [{"text": "Treat workspace updates as silent evidence. "
            "Wait for a question, then explain using the learner's current page, selection or mark. "
            "Reply briefly in English."}]},
    }
    payload = {
        "uses": 1,
        "expireTime": (now + timedelta(minutes=30)).isoformat(),
        "newSessionExpireTime": (now + timedelta(minutes=1)).isoformat(),
        "bidiGenerateContentSetup": setup,
    }
    try:
        async with httpx.AsyncClient(timeout=12) as client:
            response = await client.post(
                "https://generativelanguage.googleapis.com/v1beta/auth_tokens",
                headers={"x-goog-api-key": key}, json=payload)
        response.raise_for_status()
        name = response.json().get("name")
        if not isinstance(name, str) or not name.startswith("auth_tokens/") or len(name) <= 12:
            raise ValueError()
    except (httpx.HTTPError, AttributeError, ValueError):
        raise HTTPException(502, "Unable to issue a Live token") from None
    require_google(request)
    return JSONResponse({"token": name, "model": MODEL}, headers={"Cache-Control": "no-store"})


@app.get("/")
@app.get("/app")
@app.get("/demo-user")
def workspace():
    return FileResponse(ROOT / "frontend" / "index.html")


app.mount("/assets", StaticFiles(directory=ROOT / "frontend"), name="assets")
