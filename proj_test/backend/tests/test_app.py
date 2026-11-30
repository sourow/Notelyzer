import io
import json
import sqlite3
import time
from datetime import datetime, timezone

import fitz
import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

import config
from app import app
from services import store


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(config, "DATA", tmp_path)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    with TestClient(app) as c:
        yield c


def grant(c, provider, value=True):
    assert c.post("/api/session/consent", json=dict(provider=provider,accepted=value)).status_code==200


def pdf_bytes():
    with fitz.open() as doc:
        doc.new_page().insert_text((72,72),"Private test phrase")
        return doc.tobytes()


def upload(c, data=None, name="équations.pdf"):
    return c.post("/api/documents/upload",files={"file":(name,pdf_bytes() if data is None else data,"text/plain")})


def test_routes_and_prompt(client):
    for path in ("","app","demo-user","admin","demo-admin","audit","prompt","docs","architecture","data","security","presentation","pitchdeck","api/docs"):
        assert client.get("/"+path).status_code==200
    assert client.get("/api/health").json()=={"status":"ok"}
    assert "/api/voice/live-token" in client.get("/openapi.json").json()["paths"]
    assert client.get("/prompt/download").content==(config.BASE.parent/"MASTER_PROMPT.md").read_bytes()


def test_ownership_restart_retention(client):
    assert client.post("/api/session").json()=={"storage":False,"google":False}
    cookie=client.cookies[store.COOKIE]
    assert upload(client).status_code==403
    grant(client,"storage");grant(client,"google")
    assert client.get("/api/documents/sample-algebra").status_code==200
    res=upload(client);assert res.status_code==200 and res.headers["cache-control"]=="no-store"
    meta=res.json();assert meta["filename"]=="équations.pdf" and meta["pages"][0]["has_text"]
    base="/api/documents/"+meta["document_id"]
    with TestClient(app) as b:
        b.post("/api/session");assert b.get(base+"/file").status_code==404 and b.delete(base).status_code==404
    with TestClient(app) as restart:
        restart.cookies.set(store.COOKIE,cookie)
        assert restart.post("/api/session").json()==dict(storage=True,google=True)
        original=restart.get(base+"/file");assert original.headers["cache-control"]=="no-store" and original.content.startswith(b"%PDF")
    assert client.cookies[store.COOKIE]==cookie
    with store.transaction() as db:db.execute("UPDATE docs SET touched=?",(time.time()-3601,))
    assert client.get(base+"/file").status_code==404
    store.sweep();assert not list(store.uploads().iterdir())
    doc=upload(client).json()["document_id"]
    assert client.delete("/api/documents/"+doc).status_code==204
    assert client.get("/api/documents/"+doc+"/file").status_code==404
    upload(client);grant(client,"storage",False);assert not list(store.uploads().iterdir())
    assert client.get("/api/documents/sample-algebra/file").status_code==200


def test_validation_and_rollback(client,monkeypatch):
    grant(client,"storage")
    for data,code in [(b"no",415),(b"%PDF-not valid",400),(b"\xff\xd8\xffbad",400)]:
        assert upload(client,data).status_code==code
    with fitz.open() as pdf:
        pdf.new_page()
        encrypted=pdf.tobytes(encryption=fitz.PDF_ENCRYPT_AES_256,owner_pw="owner",user_pw="secret")
    assert upload(client,encrypted).status_code==400
    for fmt in ("JPEG","WEBP","PNG"):
        buf=io.BytesIO();Image.new("RGB",(20,20)).save(buf,fmt)
        assert upload(client,buf.getvalue()).json()["pages"]==[dict(page=1,text="",has_text=False)]
    buf=io.BytesIO();Image.new("1",(4001,4000)).save(buf,"PNG")
    assert upload(client,buf.getvalue()).status_code==413
    monkeypatch.setattr(config,"LIMIT",12)
    assert upload(client).status_code==413
    monkeypatch.setattr(config,"LIMIT",1000000)
    before=set(store.uploads().iterdir())
    from pathlib import Path
    def fail(*args):raise OSError("test staging failure")
    monkeypatch.setattr(Path,"rename",fail)
    with TestClient(app,raise_server_exceptions=False) as c:
        grant(c,"storage");assert upload(c).status_code==500
    assert before==set(store.uploads().iterdir())


def test_token_constraints(client,monkeypatch):
    route="/api/voice/live-token"
    assert client.post(route).status_code==403
    grant(client,"google")
    assert client.post(route).status_code==503
    monkeypatch.setenv("GEMINI_API_KEY","test-only")
    assert client.post(route,headers={"Sec-Fetch-Site":"cross-site"}).status_code==403
    reply={"name":"auth_tokens/mock"}
    async def mock_post(self,url,headers,json):
        assert url.endswith("/v1beta/auth_tokens") and headers["x-goog-api-key"]=="test-only"
        assert self.timeout.read==12
        now=datetime.now(timezone.utc)
        assert 55<(datetime.fromisoformat(json["newSessionExpireTime"])-now).total_seconds()<=60
        assert 1795<(datetime.fromisoformat(json["expireTime"])-now).total_seconds()<=1800
        setup=json["bidiGenerateContentSetup"]
        assert json["uses"]==1 and setup["model"]==config.MODEL and setup["generationConfig"]["responseModalities"]==["AUDIO"]
        return httpx.Response(200,json=reply,request=httpx.Request("POST",url))
    monkeypatch.setattr(httpx.AsyncClient,"post",mock_post)
    response=client.post(route)
    assert response.json()=={"model":config.MODEL,"token":"auth_tokens/mock"} and response.headers["cache-control"]=="no-store"
    reply["name"]="secret";assert client.post(route).status_code==502
    grant(client,"google",False);assert client.post(route).status_code==403

