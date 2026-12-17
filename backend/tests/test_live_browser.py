"""Optional real Chromium regression. Set LIVE_TEST_BROWSER to its executable."""
import os
import re
import socket
import subprocess
import threading
from pathlib import Path
from queue import Queue

import pymupdf
import pytest
import uvicorn
import httpx
from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, Response

from app import FRONTEND_DIR, app
from config import settings
from service import auth_service, document_service, term_helper


@pytest.mark.skipif(not os.environ.get("LIVE_TEST_BROWSER"), reason="opt-in Chromium smoke test")
@pytest.mark.parametrize("mode", ["watcher", "hybrid", "restore"])
def test_live_workspace(tmp_path, monkeypatch, mode):
    evidence = mode == "hybrid"
    # Exercise the real cookie dependency instead of the legacy test override.
    app.dependency_overrides.clear()
    monkeypatch.setattr(document_service, "UPLOADS_ROOT", tmp_path / "uploads")
    monkeypatch.setattr(settings, "LOCAL_EVIDENCE_ENABLED", evidence)
    monkeypatch.setattr(settings, "LOCAL_TERM_HELPER_ENABLED", evidence)
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "isolated-test-key")

    def issue_token(url, *, headers, json, timeout):
        setup = json["bidiGenerateContentSetup"]
        assert bool(setup.get("tools")) == evidence
        return httpx.Response(200, request=httpx.Request("POST", url), json={"name": "auth_tokens/mock"})

    async def complete_term(messages):
        return "distributive property" if "distributive property" in messages[1]["content"] else ""

    monkeypatch.setattr(httpx, "post", issue_token)
    monkeypatch.setattr(term_helper, "_completion", complete_term)
    site = FastAPI()
    results = Queue()
    script_name = "restore_browser.js" if mode == "restore" else "live_browser.js"
    script = Path(__file__).with_name(script_name).read_text(encoding="utf-8")

    def test_page(filename):
        html = (FRONTEND_DIR / filename).read_text(encoding="utf-8")
        html = re.sub(r'<script defer src="https:[^"]+"></script>', "", html)
        html = re.sub(r'<link [^>]+href="https:[^"]+"[^>]*>', "", html)
        return HTMLResponse(html.replace("</head>", "<script>" + script + "</script></head>"))

    @site.get("/login.html")
    def login_page():
        return test_page("login.html")

    @site.get("/")
    def index():
        response = test_page("index.html")
        if mode == "restore":
            return response
        _, token = auth_service.register("browser@example.com", "browser-test-password")
        response.set_cookie(
            "notelyzer_session", token, path="/", httponly=True, samesite="lax"
        )
        return response

    @site.get("/fixture.pdf")
    def fixture():
        with pymupdf.open() as doc:
            pages = ("First selected passage", "Second page content")
            if evidence:
                pages = ("Contents", "The distributive property multiplies each term inside brackets.",
                         "Exercises", "Division by a factor", "Practice", "3(x + 2) = 3x + 2")
            for text in pages:
                doc.new_page().insert_text((40, 40), text)
            return Response(doc.tobytes(), media_type="application/pdf")

    @site.post("/result")
    async def report(req: Request):
        results.put(await req.json())

    site.mount("/", app)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
        server = uvicorn.Server(uvicorn.Config(site, log_level="error"))
        thread = threading.Thread(target=server.run, kwargs={"sockets": [sock]}, daemon=True)
        thread.start()
        try:
            with subprocess.Popen([
                os.environ["LIVE_TEST_BROWSER"], "--headless=new", "--disable-gpu",
                "--disable-background-networking", "--no-first-run",
                "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
                "--autoplay-policy=no-user-gesture-required", f"--user-data-dir={tmp_path / 'browser'}",
                f"http://127.0.0.1:{port}/?mode={mode}",
            ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as browser:
                try:
                    assert results.get(timeout=45) == "passed"
                finally:
                    browser.terminate()
        finally:
            server.should_exit = True
            thread.join(5)
