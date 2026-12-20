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
from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, Response

from app import FRONTEND_DIR, app
from service import document_service


@pytest.mark.skipif(not os.environ.get("LIVE_TEST_BROWSER"), reason="opt-in Chromium smoke test")
def test_live_workspace(tmp_path, monkeypatch):
    monkeypatch.setattr(document_service, "UPLOADS_ROOT", tmp_path / "uploads")
    site = FastAPI()
    results = Queue()
    script = Path(__file__).with_name("live_browser.js").read_text(encoding="utf-8")

    @site.get("/")
    def index():
        html = (FRONTEND_DIR / "index.html").read_text(encoding="utf-8")
        html = re.sub(r'<script defer src="https:[^"]+"></script>', "", html)
        html = re.sub(r'<link [^>]+href="https:[^"]+"[^>]*>', "", html)
        return HTMLResponse(html.replace("</head>", "<script>" + script + "</script></head>"))

    @site.get("/fixture.pdf")
    def fixture():
        with pymupdf.open() as doc:
            for text in ("First selected passage", "Second page content"):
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
                f"http://127.0.0.1:{port}/",
            ], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL) as browser:
                try:
                    assert results.get(timeout=45) == "passed"
                finally:
                    browser.terminate()
        finally:
            server.should_exit = True
            thread.join(5)
