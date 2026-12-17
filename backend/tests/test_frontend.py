"""Frontend static mount (Task 4): / serves the vanilla-JS frontend, and every
module/script/stylesheet the page references actually resolves (regression for
the Task 4 review: a module-relative import 404'd and the app never booted —
no test loaded the module graph)."""
import re
from pathlib import Path
from urllib.parse import urljoin, urlsplit

from fastapi.testclient import TestClient

import app

FRONTEND = Path(__file__).resolve().parent.parent.parent / "frontend"


def test_root_serves_index_html():
    client = TestClient(app.app)
    r = client.get("/")
    assert r.status_code == 200
    assert "text/html" in r.headers["content-type"]
    assert "Notelyzer" in r.text


def test_api_still_reaches_routers_after_mount():
    client = TestClient(app.app)
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}


def test_login_page_and_assets_load():
    client = TestClient(app.app)
    page = client.get("/login.html")
    assert page.status_code == 200
    assert 'id="login-form"' in page.text
    assert 'id="register-form"' in page.text
    for url in re.findall(r'<script[^>]+src=["\']([^"\']+)["\']', page.text):
        assert client.get(urljoin("/login.html", url)).status_code == 200


def _relative_specs(text: str) -> list[str]:
    """Relative specifiers in import/export statements and new URL(..., import.meta.url)."""
    specs = []
    for m in re.finditer(r'(?:import|export)\s+(?:[\w$*\s{},]+\s+from\s+)?["\']([^"\']+)["\']', text):
        if m.group(1).startswith("."):
            specs.append(m.group(1))
    for m in re.finditer(r'new URL\(\s*["\']([^"\']+)["\']\s*,\s*import\.meta\.url', text):
        if m.group(1).startswith("."):
            specs.append(m.group(1))
    for m in re.finditer(r'import\(\s*["\']([^"\']+)["\']\s*\)', text):
        if m.group(1).startswith("."):
            specs.append(m.group(1))
    return specs


def test_module_graph_loads():
    client = TestClient(app.app)
    index = client.get("/").text

    queue: list[str] = []
    for url in re.findall(r'<(?:script|link)[^>]+(?:src|href)=["\']([^"\']+)["\']', index):
        if not url.startswith(("http://", "https://", "/api")):
            queue.append(urljoin("/", url))

    seen: set[str] = set()
    while queue:
        url = queue.pop()
        if url in seen:
            continue
        seen.add(url)
        r = client.get(url)
        assert r.status_code == 200, f"referenced asset 404s: {url}"
        if urlsplit(url).path.rsplit(".", 1)[-1] in ("js", "mjs"):
            # Browsers enforce strict MIME for module scripts.
            assert "javascript" in r.headers.get("content-type", ""), (
                f"module served as {r.headers.get('content-type')!r} (browsers refuse it): {url}"
            )
            for spec in _relative_specs(r.text):
                queue.append(urljoin(url, spec))

    visited_paths = {urlsplit(url).path for url in seen}
    assert "/assets/js/auth.js" in visited_paths
    assert "/assets/js/app.js" in visited_paths


def test_voice_ui_wired():
    """Voice (Spec §5.5, demo slice): mic button present, voice-controls.js
    reachable through the module graph, and wired to the voice endpoints."""
    client = TestClient(app.app)
    index = client.get("/").text
    assert 'id="mic-btn"' in index

    js = client.get("/assets/js/voice-controls.js")
    assert js.status_code == 200, "voice-controls.js missing"
    assert "enableMic" in js.text
    live = client.get("/assets/js/live-session.js").text
    assert "/api/voice/live-token" in live
    assert "AudioWorkletNode" in live


def test_watcher_ui_wired():
    """Live Watcher (Spec §4.2 demo slice): ink canvas, tool buttons and the
    mark pill exist; watcher.js resolves through the module graph and does
    pointer capture + composite crop."""
    client = TestClient(app.app)
    index = client.get("/").text
    assert 'id="ink-canvas"' in index
    assert 'id="tool-pen"' in index
    assert 'id="tool-highlighter"' in index
    assert 'id="ink-pill"' in index

    js = client.get("/assets/js/watcher.js")
    assert js.status_code == 200, "watcher.js missing"
    assert "pointerdown" in js.text
    assert 'toDataURL("image/jpeg"' in js.text
    assert "getBoundingClientRect" in js.text  # coordinate rule (Spec §4.2)
