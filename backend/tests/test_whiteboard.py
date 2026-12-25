"""Tests for AI visual whiteboard deep explanations, SVG sanitization, fallback, and cascade."""
from io import BytesIO
import base64
import json

import httpx
import pymupdf
from PIL import Image
import pytest
from fastapi.testclient import TestClient

from app import app
from config import settings
from service import whiteboard_service


@pytest.fixture
def wb_clients(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "DATABASE_PATH", tmp_path / "wb.db")
    monkeypatch.setattr(settings, "GEMINI_API_KEY", "test-gemini-key")
    monkeypatch.setattr(settings, "WHITEBOARD_IMAGE_MODEL", "")
    monkeypatch.setattr(settings, "WHITEBOARD_MODEL", "models/gemini-3.1-flash-lite")
    app.dependency_overrides.clear()
    with TestClient(app) as client_a, TestClient(app) as client_b:
        yield client_a, client_b
    app.dependency_overrides.clear()


def _register(client, email):
    r = client.post("/api/auth/register", json={"email": email, "password": "a-long-test-password"})
    assert r.status_code == 201, r.text
    return r.json()


def _upload(client, filename="fet.pdf", text="Section 9.2 AC load line and Rgs"):
    with pymupdf.open() as doc:
        doc.new_page().insert_text((40, 40), text)
        pdf_bytes = doc.tobytes()
    r = client.post(
        "/api/documents/upload",
        files={"file": (filename, pdf_bytes, "application/pdf")},
    )
    assert r.status_code == 200, r.text
    return r.json()


def _tiny_png_b64():
    buf = BytesIO()
    Image.new("RGB", (8, 8), color=(255, 255, 255)).save(buf, format="PNG")
    return base64.b64encode(buf.getvalue()).decode("ascii")


def test_sanitize_svg_strips_scripts_event_handlers_and_keeps_geometry():
    dirty = (
        '<svg viewBox="0 0 760 400" onload="alert(1)">'
        '<script>alert(2)</script>'
        '<foreignObject><div>evil</div></foreignObject>'
        '<rect x="10" y="10" width="100" height="50" fill="#e5f1ee" onclick="evil()"/>'
        '<text x="20" y="35" fill="#172026">V = IR</text>'
        '</svg>'
    )
    clean = whiteboard_service.sanitize_svg(dirty)
    assert "<svg" in clean and "</svg>" in clean
    assert "<rect" in clean and "V = IR" in clean
    assert "script" not in clean.lower()
    assert "foreignobject" not in clean.lower()
    assert "onload" not in clean.lower()
    assert "onclick" not in clean.lower()
    assert whiteboard_service.sanitize_svg("<!DOCTYPE svg><svg></svg>") == ""

    # Verify per-page ID namespacing isolates marker/gradient IDs across stacked sheets.
    with_marker = (
        '<svg viewBox="0 0 760 400">'
        '<defs><marker id="arrow" markerWidth="8" markerHeight="8"><path d="M0,0 L8,4 L0,8 Z"/></marker></defs>'
        '<line x1="10" y1="10" x2="100" y2="10" stroke="#135d52" marker-end="url(#arrow)"/>'
        '</svg>'
    )
    ns1 = whiteboard_service.sanitize_svg(with_marker, id_prefix="wb_p1_")
    ns2 = whiteboard_service.sanitize_svg(with_marker, id_prefix="wb_p2_")
    assert 'id="wb_p1_arrow"' in ns1 and 'marker-end="url(#wb_p1_arrow)"' in ns1
    assert 'id="wb_p2_arrow"' in ns2 and 'marker-end="url(#wb_p2_arrow)"' in ns2
    assert 'id="arrow"' not in ns1 and 'id="arrow"' not in ns2


def test_whiteboard_explain_continue_owner_isolation_csrf_and_cascade(wb_clients, monkeypatch):
    client_a, client_b = wb_clients
    _register(client_a, "alice@example.com")
    _register(client_b, "bob@example.com")
    doc_id = _upload(client_a)["document_id"]

    seen_prompts = []

    def fake_transport(request):
        body = json.loads(request.content)
        seen_prompts.append(body["contents"][0]["parts"][0]["text"])
        idx = len(seen_prompts)
        payload = {
            "title": f"AC Load Line Part {idx}",
            "diagram_svg": '<svg viewBox="0 0 760 400"><rect x="20" y="20" width="200" height="80" fill="#e5f1ee"/><text x="40" y="65">Step</text></svg>',
            "steps": [{"heading": f"Concept {idx}", "body": "Apply $I_D = I_{DSS}(1 - V_{GS}/V_P)^2$."}],
            "takeaway": f"Takeaway {idx}",
        }
        return httpx.Response(
            200,
            json={"candidates": [{"content": {"parts": [{"text": json.dumps(payload)}]}}]},
        )

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        whiteboard_service.httpx,
        "AsyncClient",
        lambda **kw: real_client(**kw, transport=httpx.MockTransport(fake_transport)),
    )

    # Empty initially.
    assert client_a.get(f"/api/documents/{doc_id}/whiteboard").json() == {"pages": []}

    # Cross-origin POST blocked with 403.
    csrf = client_a.post(
        f"/api/documents/{doc_id}/whiteboard/explain",
        json={"source_page": 1, "mark_text": "AC load line"},
        headers={"Origin": "https://evil.example"},
    )
    assert csrf.status_code == 403

    # Foreign user gets 404 before Gemini is called.
    assert client_b.get(f"/api/documents/{doc_id}/whiteboard").status_code == 404
    assert (
        client_b.post(
            f"/api/documents/{doc_id}/whiteboard/explain",
            json={"source_page": 1, "mark_text": "AC load line"},
        ).status_code
        == 404
    )
    assert not seen_prompts

    # Create White page 1.
    p1 = client_a.post(
        f"/api/documents/{doc_id}/whiteboard/explain",
        json={"source_page": 1, "mark_text": "AC load line", "crop_base64": _tiny_png_b64(), "crop_mime": "image/png"},
    )
    assert p1.status_code == 201, p1.text
    b1 = p1.json()
    assert b1["page_index"] == 1
    assert b1["source_page"] == 1
    assert b1["title"] == "AC Load Line Part 1"
    assert "<svg" in b1["diagram_svg"]
    assert "I_{DSS}" in b1["notes_md"]

    # Continue deeper -> creates White page 2 below page 1 with prior context.
    p2 = client_a.post(
        f"/api/documents/{doc_id}/whiteboard/explain",
        json={
            "source_page": 1,
            "question": "Show a worked numerical example",
            "continue_from_page_id": b1["id"],
        },
    )
    assert p2.status_code == 201, p2.text
    b2 = p2.json()
    assert b2["page_index"] == 2
    assert "Previous whiteboard page (#1" in seen_prompts[1]
    assert "Original focus: AC load line" in seen_prompts[1]
    assert "worked numerical example" in seen_prompts[1]

    # List returns both pages in order.
    listed = client_a.get(f"/api/documents/{doc_id}/whiteboard").json()["pages"]
    assert [p["page_index"] for p in listed] == [1, 2]

    # Delete page 1; page 2 remains.
    assert client_a.delete(f"/api/documents/{doc_id}/whiteboard/{b1['id']}").status_code == 204
    remaining = client_a.get(f"/api/documents/{doc_id}/whiteboard").json()["pages"]
    assert [p["id"] for p in remaining] == [b2["id"]]

    # Deleting parent document cascades remaining whiteboard pages.
    assert client_a.delete(f"/api/documents/{doc_id}").status_code == 204
    assert client_a.get(f"/api/documents/{doc_id}/whiteboard").status_code == 404


def test_whiteboard_image_model_with_automatic_fallback_on_429(wb_clients, monkeypatch):
    client_a, _ = wb_clients
    _register(client_a, "student@example.com")
    doc_id = _upload(client_a)["document_id"]
    monkeypatch.setattr(settings, "WHITEBOARD_IMAGE_MODEL", "models/gemini-3.1-flash-image")

    mode = {"image_ok": True}

    def fake_transport(request):
        if "flash-image" in str(request.url):
            if not mode["image_ok"]:
                return httpx.Response(429, json={"error": {"code": 429}})
            return httpx.Response(
                200,
                json={
                    "candidates": [{
                        "content": {
                            "parts": [
                                {"text": "FET Circuit Diagram\nKey relation: $I_D = g_m V_{GS}$"},
                                {"inlineData": {"mimeType": "image/png", "data": _tiny_png_b64()}},
                            ]
                        }
                    }]
                },
            )
        return httpx.Response(
            200,
            json={
                "candidates": [{
                    "content": {
                        "parts": [{
                            "text": json.dumps({
                                "title": "Fallback SVG Sheet",
                                "diagram_svg": '<svg viewBox="0 0 760 400"><circle cx="100" cy="100" r="40"/></svg>',
                                "steps": [{"heading": "Step 1", "body": "Fallback works."}],
                                "takeaway": "Graceful fallback.",
                            })
                        }]
                    }
                }]
            },
        )

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        whiteboard_service.httpx,
        "AsyncClient",
        lambda **kw: real_client(**kw, transport=httpx.MockTransport(fake_transport)),
    )

    # 1. Image model succeeds -> stores blob and serves /image.
    r1 = client_a.post(f"/api/documents/{doc_id}/whiteboard/explain", json={"source_page": 1})
    assert r1.status_code == 201
    b1 = r1.json()
    assert b1["has_image"] is True
    assert b1["image_url"].endswith(f"/whiteboard/{b1['id']}/image")
    img_resp = client_a.get(b1["image_url"])
    assert img_resp.status_code == 200
    assert img_resp.headers["content-type"] == "image/png"

    # 2. Image model hits 429 -> automatically falls back to structured SVG+KaTeX.
    mode["image_ok"] = False
    r2 = client_a.post(f"/api/documents/{doc_id}/whiteboard/explain", json={"source_page": 1})
    assert r2.status_code == 201
    b2 = r2.json()
    assert b2["has_image"] is False
    assert b2["title"] == "Fallback SVG Sheet"
    assert "<circle" in b2["diagram_svg"]


def test_whiteboard_patch_edit_restore_validation_and_idempotent_ids(wb_clients, monkeypatch):
    client_a, client_b = wb_clients
    _register(client_a, "editor@example.com")
    _register(client_b, "intruder@example.com")
    doc_id = _upload(client_a)["document_id"]

    seen_requests = []

    def fake_transport(request):
        body = json.loads(request.content)
        parts = body["contents"][0]["parts"]
        seen_requests.append(parts)
        idx = len(seen_requests)
        if idx == 1:
            payload = {
                "title": "Initial FET Circuit",
                "diagram_svg": (
                    '<svg viewBox="0 0 760 400">'
                    '<defs><marker id="arrow" markerWidth="8" markerHeight="8"><path d="M0,0 L8,4 L0,8 Z"/></marker></defs>'
                    '<line x1="10" y1="20" x2="100" y2="20" stroke="#135d52" marker-end="url(#arrow)"/>'
                    '</svg>'
                ),
                "steps": [{"heading": "Bias", "body": "Initial DC bias $V_{GS}$."}],
                "takeaway": "Initial takeaway.",
            }
        else:
            # Simulate Gemini echoing the already-namespaced marker ID while redrawing.
            existing_text = parts[0]["text"]
            assert "Initial FET Circuit" in existing_text
            assert "RED hand-drawn" in existing_text
            assert "split DC and AC" in existing_text
            assert len(parts) == 2 and parts[1]["inlineData"]["mimeType"] == "image/png"
            payload = {
                "title": "Updated DC & AC FET Circuit",
                "diagram_svg": (
                    '<svg viewBox="0 0 760 400">'
                    '<defs><marker id="arrow" markerWidth="8" markerHeight="8"><path d="M0,0 L8,4 L0,8 Z"/></marker></defs>'
                    '<rect x="20" y="20" width="300" height="120" fill="#e8f0fe"/>'
                    '<line x1="30" y1="50" x2="220" y2="50" stroke="#1a73e8" marker-end="url(#arrow)"/>'
                    '</svg>'
                ),
                "steps": [{"heading": "Split view", "body": "DC left, AC right."}],
                "takeaway": "Updated takeaway.",
            }
        return httpx.Response(
            200,
            json={"candidates": [{"content": {"parts": [{"text": json.dumps(payload)}]}}]},
        )

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        whiteboard_service.httpx,
        "AsyncClient",
        lambda **kw: real_client(**kw, transport=httpx.MockTransport(fake_transport)),
    )

    p1 = client_a.post(f"/api/documents/{doc_id}/whiteboard/explain", json={"source_page": 1}).json()
    page_id = p1["id"]
    prefix = f"wb_{page_id}_"
    assert f'id="{prefix}arrow"' in p1["diagram_svg"]
    # Verify sanitize_svg is idempotent when called again on an already-prefixed SVG.
    resanitized = whiteboard_service.sanitize_svg(p1["diagram_svg"], id_prefix=prefix)
    assert f'id="{prefix}arrow"' in resanitized
    assert f"{prefix}{prefix}" not in resanitized

    # Blank instruction rejected with 422.
    assert client_a.patch(
        f"/api/documents/{doc_id}/whiteboard/{page_id}",
        json={"instruction": "   "},
    ).status_code == 422

    # Cross-origin PATCH blocked with 403.
    assert client_a.patch(
        f"/api/documents/{doc_id}/whiteboard/{page_id}",
        json={"instruction": "Redraw"},
        headers={"Origin": "https://evil.example"},
    ).status_code == 403

    # Foreign user gets 404.
    assert client_b.patch(
        f"/api/documents/{doc_id}/whiteboard/{page_id}",
        json={"instruction": "Redraw"},
    ).status_code == 404

    # Missing page ID gets 404.
    assert client_a.patch(
        f"/api/documents/{doc_id}/whiteboard/nonexistent",
        json={"instruction": "Redraw"},
    ).status_code == 404

    # Live in-place edit with annotated red-pen PNG updates row in place & preserves page_index.
    edited_resp = client_a.patch(
        f"/api/documents/{doc_id}/whiteboard/{page_id}",
        json={
            "instruction": "Please split DC and AC side by side",
            "annotated_image_base64": _tiny_png_b64(),
            "annotated_image_mime": "image/png",
        },
    )
    assert edited_resp.status_code == 200, edited_resp.text
    edited = edited_resp.json()
    assert edited["id"] == page_id
    assert edited["page_index"] == 1
    assert edited["title"] == "Updated DC & AC FET Circuit"
    assert "<rect" in edited["diagram_svg"]
    assert f'id="{prefix}arrow"' in edited["diagram_svg"]
    assert f"{prefix}{prefix}" not in edited["diagram_svg"]

    # Undo restore snapshot persists cleanly without calling Gemini and re-sanitizes SVG.
    before_calls = len(seen_requests)
    restored_resp = client_a.patch(
        f"/api/documents/{doc_id}/whiteboard/{page_id}",
        json={
            "restore_title": p1["title"],
            "restore_notes_md": p1["notes_md"],
            "restore_diagram_svg": p1["diagram_svg"] + "<script>alert(1)</script>",
        },
    )
    assert restored_resp.status_code == 200, restored_resp.text
    assert len(seen_requests) == before_calls
    restored = restored_resp.json()
    assert restored["title"] == "Initial FET Circuit"
    assert "script" not in restored["diagram_svg"].lower()
    assert f"{prefix}{prefix}" not in restored["diagram_svg"]


def test_whiteboard_multi_section_handwritten_notebook_sanitizes_each_svg_and_restores(wb_clients, monkeypatch):
    client_a, _ = wb_clients
    _register(client_a, "notebook@example.com")
    doc_id = _upload(client_a, text="Transistor Switch Vcc=12V Rs=600k Rc=1.5k RE=1.5k beta=145")["document_id"]

    seen_prompts = []

    def fake_transport(request):
        body = json.loads(request.content)
        seen_prompts.append(body["contents"][0]["parts"][0]["text"])
        if len(seen_prompts) == 1:
            payload = {
                "title": "Transistor Switch : Circuit diagram and operation with the load",
                "sections": [
                    {
                        "number": 1,
                        "heading": "Given circuit (from the question):",
                        "layout": "diagram_left_values_right",
                        "diagram_svg": (
                            '<svg viewBox="0 0 380 220" onload="evil()">'
                            '<defs><marker id="arrow"><path d="M0,0 L6,3 L0,6 Z"/></marker></defs>'
                            '<line x1="20" y1="20" x2="120" y2="20" stroke="#23469e" marker-end="url(#arrow)"/>'
                            '<script>alert(1)</script></svg>'
                        ),
                        "right_heading": "Given values:",
                        "right_bullets": ["$V_{CC} = 12\\,\\text{V}$", "$R_S = 600\\,\\text{k}\\Omega$"],
                    },
                    {
                        "number": 3,
                        "heading": "OFF state (Cutoff):",
                        "layout": "diagram_bullets_divider_note",
                        "diagram_svg": (
                            '<svg viewBox="0 0 380 220">'
                            '<defs><marker id="arrow"><path d="M0,0 L6,3 L0,6 Z"/></marker></defs>'
                            '<circle cx="120" cy="110" r="24" stroke="#23469e" fill="none" marker-end="url(#arrow)"/>'
                            '</svg>'
                        ),
                        "bullets": ["$V_i < 0.5\\,\\text{V}$", "$I_B = 0$"],
                        "right_note": "The base-emitter junction is not forward biased.",
                    },
                    {
                        "number": 5,
                        "heading": "Power dissipation:",
                        "layout": "notes_left_boxes_right",
                        "diagram_svg": "",
                        "bullets": ["$P \\approx 0$ in cutoff"],
                        "summary": "The load receives almost all the power.",
                    },
                ],
                "boxes": [
                    {"heading": "Conclusion:", "body": "Switching uses almost zero power.", "bullets": []},
                    {"heading": "Remark:", "body": "", "bullets": ["$V_i \\approx 23\\,\\text{V}$ for ON state."]},
                ],
            }
        else:
            assert "Section #3" in seen_prompts[-1]
            payload = {
                "title": "Transistor Switch : Revised OFF State",
                "sections": [
                    {
                        "number": 3,
                        "heading": "OFF state (Cutoff — Revised):",
                        "layout": "diagram_bullets_divider_note",
                        "diagram_svg": '<svg viewBox="0 0 380 220"><rect x="20" y="20" width="80" height="40" stroke="#23469e" fill="none"/></svg>',
                        "bullets": ["$I_C \\approx I_{CEO}$"],
                        "right_note": "Leakage only.",
                    }
                ],
                "boxes": [{"heading": "Conclusion:", "body": "Revised conclusion.", "bullets": []}],
            }
        return httpx.Response(
            200,
            json={"candidates": [{"content": {"parts": [{"text": json.dumps(payload)}]}}]},
        )

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        whiteboard_service.httpx,
        "AsyncClient",
        lambda **kw: real_client(**kw, transport=httpx.MockTransport(fake_transport)),
    )

    resp = client_a.post(f"/api/documents/{doc_id}/whiteboard/explain", json={"source_page": 1})
    assert resp.status_code == 201, resp.text
    page = resp.json()
    pid = page["id"]
    assert len(page["sections"]) == 3
    assert len(page["boxes"]) == 2
    assert page["boxes"][0]["heading"] == "Conclusion:"
    # Per-section SVG IDs are uniquely namespaced & scripts stripped.
    svg1 = page["sections"][0]["diagram_svg"]
    svg2 = page["sections"][1]["diagram_svg"]
    assert "script" not in svg1.lower() and "onload" not in svg1.lower()
    assert f'id="wb_{pid}_s1_arrow"' in svg1
    assert f'id="wb_{pid}_s2_arrow"' in svg2
    assert page["diagram_svg"] == svg1

    # Targeted section edit forwards target_section to Gemini and updates in place.
    edited = client_a.patch(
        f"/api/documents/{doc_id}/whiteboard/{pid}",
        json={"instruction": "Simplify Section 3", "target_section": 3},
    )
    assert edited.status_code == 200, edited.text
    assert edited.json()["sections"][0]["heading"] == "OFF state (Cutoff — Revised):"

    # Undo restore with restore_sections_json restores all 3 sections and sanitizes SVGs.
    undo_resp = client_a.patch(
        f"/api/documents/{doc_id}/whiteboard/{pid}",
        json={
            "restore_title": page["title"],
            "restore_sections_json": json.dumps({
                "sections": [
                    {**page["sections"][0], "diagram_svg": page["sections"][0]["diagram_svg"] + "<script>bad()</script>"},
                    *page["sections"][1:],
                ],
                "boxes": page["boxes"],
            }),
        },
    )
    assert undo_resp.status_code == 200, undo_resp.text
    undone = undo_resp.json()
    assert len(undone["sections"]) == 3
    assert len(undone["boxes"]) == 2
    assert "script" not in undone["sections"][0]["diagram_svg"].lower()
