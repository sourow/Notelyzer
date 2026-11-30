import json
import secrets
import shutil
import tempfile
import time
from pathlib import Path

from fastapi import APIRouter, HTTPException, Request, Response, UploadFile
from fastapi.responses import FileResponse
import config
from models.consent import Consent
from services import store
from services.parse import inspect_document

router = APIRouter(prefix="/api")
PRIVATE = {"Cache-Control": "no-store"}


@router.post("/session")
def start(request: Request, response: Response):
    with store.transaction() as db:
        s = store.session(db, request, response)
        return {p: bool(s[p]) for p in ("storage", "google")}


@router.post("/session/consent")
def consent(choice: Consent, request: Request, response: Response):
    with store.transaction() as db:
        s = store.session(db, request, response)
        db.execute(f"UPDATE sessions SET {choice.provider}=? WHERE id=?", (choice.accepted, s["id"]))
        if choice.provider == "storage" and not choice.accepted:
            for row in db.execute("SELECT id FROM docs WHERE owner=?", (s["id"],)).fetchall():
                store.drop(db, row["id"])
    return {"provider": choice.provider, "accepted": choice.accepted}


@router.post("/documents/upload")
def upload(request: Request, response: Response, file: UploadFile):
    response.headers.update(PRIVATE)
    with store.transaction() as db:
        store.grant(db, request, "storage")
    if file.size is not None and file.size > config.LIMIT:
        raise HTTPException(413, "File exceeds upload limit")
    data = file.file.read(config.LIMIT + 1)
    if len(data) > config.LIMIT:
        raise HTTPException(413, "File exceeds upload limit")
    ext, pages = inspect_document(data)
    doc = secrets.token_hex(6)
    result = dict(document_id=doc, filename=file.filename or "Document", doc_type="pdf" if ext=="pdf" else "image",
                  page_count=len(pages), pages=pages)
    stage = Path(tempfile.mkdtemp(dir=store.uploads(), prefix=".stage-"))
    dest = store.uploads() / doc
    moved = False
    try:
        (stage / ("source."+ext)).write_bytes(data)
        (stage / "pages.json").write_text(json.dumps(result, ensure_ascii=False), encoding="utf-8")
        with store.transaction() as db:
            owner = store.grant(db, request, "storage")
            db.execute("INSERT INTO docs VALUES(?,?,?)", (doc, owner, time.time()))
            stage.rename(dest)
            moved = True
    except BaseException:
        shutil.rmtree(dest if moved else stage, ignore_errors=True)
        raise
    return result


@router.get("/documents/{doc}/file")
def original(doc: str, request: Request):
    if doc == "sample-algebra":
        return FileResponse(config.SAMPLE / "algebra.pdf", media_type="application/pdf")
    with store.transaction() as db:
        store.owned(db, request, doc)
        path = next((store.uploads()/doc).glob("source.*"), None)
        if path is None:
            raise HTTPException(404)
        # Snapshot the bounded upload while ownership is locked. A simultaneous
        # withdrawal can then unlink it even on Windows while the response drains.
        data = path.read_bytes()
    mime = {".pdf":"application/pdf",".jpg":"image/jpeg",".png":"image/png",".webp":"image/webp"}
    return Response(data, media_type=mime[path.suffix], headers=PRIVATE)


@router.get("/documents/{doc}")
def metadata(doc: str, request: Request, response: Response):
    if doc == "sample-algebra":
        return json.loads((config.SAMPLE/"pages.json").read_text("utf-8"))
    response.headers.update(PRIVATE)
    with store.transaction() as db:
        store.owned(db, request, doc)
        return json.loads((store.uploads()/doc/"pages.json").read_text("utf-8"))


@router.delete("/documents/{doc}")
def delete(doc: str, request: Request):
    with store.transaction() as db:
        store.owned(db, request, doc)
        store.drop(db, doc)
    return Response(status_code=204, headers=PRIVATE)

