"""Generate, sanitize, and persist illustrated AI whiteboard explanation pages."""
from __future__ import annotations

import base64
from io import BytesIO
import json
import logging
import re
import time
import uuid
import xml.etree.ElementTree as ET

import httpx
from PIL import Image

from config import settings
from service import db, document_repository

logger = logging.getLogger(__name__)

_SAFE_SVG_TAGS = {
    "svg", "g", "path", "line", "polyline", "polygon", "rect", "circle",
    "ellipse", "text", "tspan", "defs", "marker", "lineargradient",
    "radialgradient", "stop", "title", "desc",
}
_SAFE_SVG_ATTRS = {
    "viewbox", "width", "height", "xmlns", "x", "y", "x1", "y1", "x2", "y2",
    "cx", "cy", "r", "rx", "ry", "d", "points", "fill", "fill-opacity",
    "stroke", "stroke-width", "stroke-linecap", "stroke-linejoin",
    "stroke-dasharray", "stroke-opacity", "opacity", "transform",
    "font-family", "font-size", "font-weight", "font-style", "text-anchor",
    "dominant-baseline", "dx", "dy", "id", "markerwidth", "markerheight",
    "refx", "refy", "orient", "markerunits", "marker-start", "marker-mid",
    "marker-end", "offset", "stop-color", "stop-opacity", "gradientunits",
    "preserveaspectratio", "class",
}
_UNSAFE_VALUE = re.compile(r"(?:javascript:|data:|vbscript:|expression\s*\(|url\s*\(\s*['\"]?https?:)", re.I)

_WHITEBOARD_SYSTEM = (
    "You are an expert visual tutor creating ONE clean, hand-drawn teacher's whiteboard study page "
    "to explain a concept deeply to a student. "
    "Return ONLY valid JSON with exact keys: "
    '{"title": string, "diagram_svg": string, "steps": [{"heading": string, "body": string}], "takeaway": string}. '
    "Rules for diagram_svg: "
    "- Must be a self-contained <svg viewBox=\"0 0 760 400\" xmlns=\"http://www.w3.org/2000/svg\">. "
    "- Draw a genuinely informative, neat teacher-whiteboard diagram specific to the topic "
    "(e.g. labeled circuit schematic, graph with axes and curves, force diagram, biological process, "
    "step-by-step visual decomposition, or annotated equation breakdown with arrows and callout boxes). "
    "- Use crisp whiteboard marker colors on a transparent/light background: "
    "ink #172026, teal #135d52, blue #1a73e8, amber #b45309, crimson #b83232, soft highlight fills #e5f1ee / #fff6cc / #e8f0fe. "
    "- Use <defs><marker id=\"arrow\" ...> for clean arrowheads, readable font-size 13-18px, "
    "generous spacing so text labels NEVER overlap lines or boxes, and stay strictly inside 0..760 x 0..400. "
    "- Do NOT include <script>, <style>, <foreignObject>, or external URLs. "
    "Rules for steps and takeaway: "
    "- Provide 3 to 5 concise, high-clarity steps explaining the intuition, mechanics, and worked reasoning. "
    "- Use LaTeX $...$ (inline) and $$...$$ (display) for all mathematical symbols and equations; "
    "escape backslashes in JSON strings (e.g. \\\\frac, \\\\times, \\\\Omega) so JSON stays valid. "
    "- Ground every equation, symbol, and label in the provided PDF page and marked crop."
)

_IMAGE_WHITEBOARD_PROMPT = (
    "Create a crisp, clean white-paper teacher's whiteboard explanation sheet for the marked section below. "
    "Draw a neat, high-contrast hand-drawn educational diagram with clear labeled sketches, arrows, "
    "color-coded marker highlights (teal, blue, amber), and generous whitespace on white dot-grid paper. "
    "Also provide concise structured study notes using LaTeX $...$ math."
)


class WhiteboardError(RuntimeError):
    """Client-safe error when whiteboard generation cannot complete."""


def sanitize_svg(raw_svg: str | None, *, id_prefix: str = "") -> str:
    """Strictly allowlist safe SVG geometry/text elements and attributes.

    When id_prefix is provided, namespaces every id and url(#id) reference so
    multiple stacked whiteboard sheets never collide in the browser DOM.
    """
    if not isinstance(raw_svg, str) or not raw_svg.strip():
        return ""
    text = raw_svg.strip()
    if "<!DOCTYPE" in text.upper() or "<!ENTITY" in text.upper():
        return ""
    start = text.find("<svg")
    end = text.rfind("</svg>")
    if start == -1 or end == -1 or end <= start:
        return ""
    snippet = text[start : end + len("</svg>")]
    try:
        root = ET.fromstring(snippet)
    except ET.ParseError:
        return ""

    def _local(tag: str) -> str:
        return tag.rsplit("}", 1)[-1] if "}" in tag else tag

    if _local(root.tag).lower() != "svg":
        return ""

    defined_ids: set[str] = set()
    if id_prefix:
        for el in root.iter():
            for attr_name, attr_val in el.attrib.items():
                if _local(attr_name).lower() == "id":
                    raw_id = str(attr_val).strip()
                    if raw_id and not raw_id.startswith(id_prefix):
                        defined_ids.add(raw_id)

    def _rewrite_url_refs(val: str) -> str:
        if not id_prefix or not defined_ids or "url(#" not in val:
            return val
        return re.sub(
            r"url\(#([^)\s]+)\)",
            lambda m: f"url(#{id_prefix}{m.group(1)})" if m.group(1) in defined_ids else m.group(0),
            val,
        )

    def _clean(elem: ET.Element) -> ET.Element | None:
        local = _local(elem.tag)
        if local.lower() not in _SAFE_SVG_TAGS:
            return None
        clean_el = ET.Element(local)
        clean_el.text = elem.text
        clean_el.tail = elem.tail
        for attr_name, attr_val in elem.attrib.items():
            clean_name = _local(attr_name)
            lower_name = clean_name.lower()
            if lower_name.startswith("on") or lower_name not in _SAFE_SVG_ATTRS:
                continue
            val_str = str(attr_val).strip()
            if _UNSAFE_VALUE.search(val_str):
                continue
            if id_prefix:
                if lower_name == "id" and val_str in defined_ids:
                    val_str = f"{id_prefix}{val_str}"
                else:
                    val_str = _rewrite_url_refs(val_str)
            clean_el.set(clean_name, val_str)
        for child in elem:
            cleaned_child = _clean(child)
            if cleaned_child is not None:
                clean_el.append(cleaned_child)
        return clean_el

    sanitized = _clean(root)
    if sanitized is None:
        return ""
    if "viewBox" not in sanitized.attrib and "viewbox" not in sanitized.attrib:
        sanitized.set("viewBox", "0 0 760 400")
    sanitized.set("xmlns", "http://www.w3.org/2000/svg")
    sanitized.attrib.pop("width", None)
    sanitized.attrib.pop("height", None)
    return ET.tostring(sanitized, encoding="unicode")


def _row_to_response(row) -> dict:
    has_image = bool(row["image_blob"] and row["image_mime"])
    doc_id = row["document_id"]
    page_id = row["id"]
    return {
        "id": page_id,
        "document_id": doc_id,
        "page_index": int(row["page_index"]),
        "source_page": int(row["source_page"]),
        "title": row["title"] or "",
        "prompt": row["prompt"] or "",
        "notes_md": row["notes_md"] or "",
        "diagram_svg": row["diagram_svg"] or "",
        "has_image": has_image,
        "image_url": f"/api/documents/{doc_id}/whiteboard/{page_id}/image" if has_image else None,
        "created_at": float(row["created_at"]),
    }


def list_pages(document_id: str, *, user_id: str) -> list[dict]:
    if not document_repository.document_exists(document_id, user_id=user_id):
        raise FileNotFoundError
    with db.transaction() as connection:
        rows = connection.execute(
            """SELECT id, document_id, page_index, source_page, title, prompt,
                      notes_md, diagram_svg, (image_blob IS NOT NULL) AS image_blob,
                      image_mime, created_at
               FROM whiteboard_pages
               WHERE document_id = ?
               ORDER BY page_index ASC, created_at ASC""",
            (document_id,),
        ).fetchall()
    return [_row_to_response(row) for row in rows]


def get_page_image(document_id: str, page_id: str, *, user_id: str) -> tuple[bytes, str] | None:
    if not document_repository.document_exists(document_id, user_id=user_id):
        raise FileNotFoundError
    with db.transaction() as connection:
        row = connection.execute(
            """SELECT image_blob, image_mime FROM whiteboard_pages
               WHERE id = ? AND document_id = ?""",
            (page_id, document_id),
        ).fetchone()
    if row is None or not row["image_blob"] or not row["image_mime"]:
        return None
    return bytes(row["image_blob"]), str(row["image_mime"])


def delete_page(document_id: str, page_id: str, *, user_id: str) -> bool:
    if not document_repository.document_exists(document_id, user_id=user_id):
        raise FileNotFoundError
    with db.transaction() as connection:
        cursor = connection.execute(
            "DELETE FROM whiteboard_pages WHERE id = ? AND document_id = ?",
            (page_id, document_id),
        )
    return cursor.rowcount > 0


def _get_prior_whiteboard_page(document_id: str, page_id: str | None) -> dict | None:
    if not page_id:
        return None
    with db.transaction() as connection:
        row = connection.execute(
            """SELECT id, document_id, page_index, source_page, title, prompt,
                      notes_md, diagram_svg, (image_blob IS NOT NULL) AS image_blob,
                      image_mime, created_at
               FROM whiteboard_pages
               WHERE id = ? AND document_id = ?""",
            (page_id, document_id),
        ).fetchone()
    return dict(row) if row is not None else None


def _update_page(
    document_id: str,
    page_id: str,
    *,
    title: str,
    prompt: str,
    notes_md: str,
    diagram_svg: str,
    image_blob: bytes | None,
    image_mime: str | None,
    user_id: str,
) -> dict:
    with db.transaction() as connection:
        owned = connection.execute(
            "SELECT 1 FROM documents WHERE id=? AND user_id=? AND status='active'",
            (document_id, user_id),
        ).fetchone()
        if owned is None:
            raise FileNotFoundError
        cursor = connection.execute(
            """UPDATE whiteboard_pages
               SET title = ?, prompt = ?, notes_md = ?, diagram_svg = ?,
                   image_blob = ?, image_mime = ?
               WHERE id = ? AND document_id = ?""",
            (
                title[:240],
                prompt[:2000],
                notes_md[:12000],
                diagram_svg[:60000],
                image_blob,
                image_mime,
                page_id,
                document_id,
            ),
        )
        if cursor.rowcount == 0:
            raise KeyError("Whiteboard page not found")
        row = connection.execute(
            """SELECT id, document_id, page_index, source_page, title, prompt,
                      notes_md, diagram_svg, (image_blob IS NOT NULL) AS image_blob,
                      image_mime, created_at
               FROM whiteboard_pages WHERE id = ?""",
            (page_id,),
        ).fetchone()
    return _row_to_response(row)


def _save_page(
    document_id: str,
    *,
    page_id: str | None = None,
    source_page: int,
    title: str,
    prompt: str,
    notes_md: str,
    diagram_svg: str,
    image_blob: bytes | None,
    image_mime: str | None,
    user_id: str,
) -> dict:
    page_id = page_id or uuid.uuid4().hex[:12]
    now = time.time()
    with db.transaction() as connection:
        owned = connection.execute(
            "SELECT 1 FROM documents WHERE id=? AND user_id=? AND status='active'",
            (document_id, user_id),
        ).fetchone()
        if owned is None:
            raise FileNotFoundError
        max_idx = connection.execute(
            "SELECT COALESCE(MAX(page_index), 0) FROM whiteboard_pages WHERE document_id = ?",
            (document_id,),
        ).fetchone()[0]
        next_index = int(max_idx) + 1
        connection.execute(
            """INSERT INTO whiteboard_pages(
                id, document_id, page_index, source_page, title, prompt,
                notes_md, diagram_svg, image_blob, image_mime, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                page_id,
                document_id,
                next_index,
                int(source_page),
                title[:240],
                prompt[:2000],
                notes_md[:12000],
                diagram_svg[:60000],
                image_blob,
                image_mime,
                now,
            ),
        )
        row = connection.execute(
            """SELECT id, document_id, page_index, source_page, title, prompt,
                      notes_md, diagram_svg, (image_blob IS NOT NULL) AS image_blob,
                      image_mime, created_at
               FROM whiteboard_pages WHERE id = ?""",
            (page_id,),
        ).fetchone()
    return _row_to_response(row)


def _format_notes_from_json(parsed: dict, *, id_prefix: str = "") -> tuple[str, str, str]:
    title = str(parsed.get("title") or "Deep Explanation").strip()[:200]
    diagram_svg = sanitize_svg(parsed.get("diagram_svg"), id_prefix=id_prefix)
    lines: list[str] = []
    steps = parsed.get("steps")
    if isinstance(steps, list):
        for idx, step in enumerate(steps[:6], start=1):
            if not isinstance(step, dict):
                continue
            heading = str(step.get("heading") or f"Step {idx}").strip()
            body = str(step.get("body") or "").strip()
            if body:
                lines.append(f"### {idx}. {heading}\n{body}")
    takeaway = str(parsed.get("takeaway") or "").strip()
    if takeaway:
        lines.append(f"**Key takeaway:** {takeaway}")
    notes_md = "\n\n".join(lines).strip()
    return title, diagram_svg, notes_md


def _decode_crop(crop_base64: str | None, crop_mime: str) -> tuple[str, str] | None:
    if not crop_base64:
        return None
    cleaned = crop_base64.strip()
    if cleaned.startswith("data:") and "," in cleaned:
        cleaned = cleaned.split(",", 1)[1]
    mime = crop_mime if crop_mime in {"image/jpeg", "image/png", "image/webp"} else "image/jpeg"
    try:
        raw = base64.b64decode(cleaned, validate=True)
        if not raw or len(raw) > 3 * 1024 * 1024:
            return None
        with Image.open(BytesIO(raw)) as img:
            img.verify()
    except Exception:
        return None
    return cleaned, mime


def _build_context_text(
    doc: dict,
    source_page: int,
    mark_text: str,
    selection: str,
    question: str,
    prior_page: dict | None,
) -> str:
    pages = doc.get("pages") or []
    page_num = max(1, min(source_page, len(pages) or 1))
    page_text = ""
    for p in pages:
        if p["page"] == page_num:
            page_text = (p.get("text") or "")[:6000]
            break

    parts = [
        f"Document: {doc['filename']} (PDF page {page_num} of {doc['page_count']})",
    ]
    if page_text.strip():
        parts.append(f"Page {page_num} text excerpt:\n{page_text.strip()}")
    if mark_text.strip():
        parts.append(f"Text under student's mark:\n{mark_text.strip()}")
    if selection.strip():
        parts.append(f"Student's selected passage:\n{selection.strip()}")
    if prior_page:
        prior_prompt = (prior_page.get("prompt") or "").strip()
        prior_focus = f"Original focus: {prior_prompt[:400]}\n" if prior_prompt else ""
        parts.append(
            f"Previous whiteboard page (#{prior_page['page_index']} — {prior_page['title']}):\n"
            f"{prior_focus}"
            f"{prior_page['notes_md'][:2500]}\n\n"
            "Continue deeper on a NEW follow-up whiteboard page below the previous page. "
            "Do NOT repeat the previous page—go deeper with a fresh diagram (e.g., worked numerical example, "
            "step-by-step circuit/graph breakdown, physical intuition, or common mistake comparison)."
        )
    if question.strip():
        parts.append(f"Student's specific request:\n{question.strip()}")
    else:
        parts.append(
            "Student's request: Explain this marked section deeply with a clear hand-drawn whiteboard diagram "
            "and worked step-by-step explanation."
        )
    return "\n\n".join(parts)


async def _call_gemini_image(context_text: str, crop: tuple[str, str] | None) -> tuple[str, bytes, str, str] | None:
    model = settings.WHITEBOARD_IMAGE_MODEL.strip()
    if not model:
        return None
    if not model.startswith("models/"):
        model = f"models/{model}"
    url = f"https://generativelanguage.googleapis.com/v1beta/{model}:generateContent"
    user_parts: list[dict] = [{"text": _IMAGE_WHITEBOARD_PROMPT + "\n\n" + context_text}]
    if crop:
        b64, mime = crop
        user_parts.append({"inlineData": {"mimeType": mime, "data": b64}})
    payload = {
        "contents": [{"role": "user", "parts": user_parts}],
        "generationConfig": {"responseModalities": ["IMAGE", "TEXT"]},
    }
    try:
        async with httpx.AsyncClient(timeout=settings.WHITEBOARD_TIMEOUT_SECONDS) as client:
            resp = await client.post(
                url,
                headers={"x-goog-api-key": settings.GEMINI_API_KEY},
                json=payload,
            )
            if resp.status_code != 200:
                logger.warning("Whiteboard image model %s returned HTTP %s; falling back to SVG+KaTeX", model, resp.status_code)
                return None
            data = resp.json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("Whiteboard image model failed (%s); falling back to SVG+KaTeX", exc)
        return None

    parts = data.get("candidates", [{}])[0].get("content", {}).get("parts", [])
    image_bytes = None
    image_mime = None
    notes_chunks: list[str] = []
    for part in parts:
        inline = part.get("inlineData")
        if inline and inline.get("data") and image_bytes is None:
            try:
                raw = base64.b64decode(inline["data"])
                with Image.open(BytesIO(raw)) as img:
                    img.verify()
                image_bytes = raw
                image_mime = inline.get("mimeType") or "image/png"
            except Exception:
                continue
        elif isinstance(part.get("text"), str) and part["text"].strip():
            notes_chunks.append(part["text"].strip())
    if not image_bytes or not image_mime:
        return None
    notes_md = "\n\n".join(notes_chunks).strip()
    first_line = notes_md.splitlines()[0].lstrip("#* ").strip()[:120] if notes_md else "Deep Visual Explanation"
    return first_line or "Deep Visual Explanation", image_bytes, image_mime, notes_md


async def _call_gemini_structured_svg(
    context_text: str, crop: tuple[str, str] | None, *, id_prefix: str = ""
) -> tuple[str, str, str]:
    model = settings.WHITEBOARD_MODEL.strip() or "models/gemini-3.1-flash-lite"
    if not model.startswith("models/"):
        model = f"models/{model}"
    url = f"https://generativelanguage.googleapis.com/v1beta/{model}:generateContent"
    user_parts: list[dict] = [{"text": context_text}]
    if crop:
        b64, mime = crop
        user_parts.append({"inlineData": {"mimeType": mime, "data": b64}})
    payload = {
        "systemInstruction": {"parts": [{"text": _WHITEBOARD_SYSTEM}]},
        "contents": [{"role": "user", "parts": user_parts}],
        "generationConfig": {
            "temperature": 0.2,
            "maxOutputTokens": 6144,
            "responseMimeType": "application/json",
            "thinkingConfig": {"thinkingBudget": 0},
        },
    }
    try:
        async with httpx.AsyncClient(timeout=settings.WHITEBOARD_TIMEOUT_SECONDS) as client:
            resp = await client.post(
                url,
                headers={"x-goog-api-key": settings.GEMINI_API_KEY},
                json=payload,
            )
            if resp.status_code != 200:
                logger.warning("Whiteboard model %s returned HTTP %s", model, resp.status_code)
                raise WhiteboardError("Gemini could not sketch the whiteboard right now. Please try again.")
            data = resp.json()
    except WhiteboardError:
        raise
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("Whiteboard request failed: %s", exc)
        raise WhiteboardError("Could not reach Gemini for deep explanation. Please retry.") from exc

    candidate = data.get("candidates", [{}])[0]
    finish_reason = candidate.get("finishReason")
    if finish_reason and finish_reason != "STOP":
        logger.warning("Whiteboard model %s finished with reason=%r", model, finish_reason)
    parts = candidate.get("content", {}).get("parts", [])
    raw_text = "".join(p.get("text", "") for p in parts if isinstance(p.get("text"), str)).strip()
    if not raw_text:
        raise WhiteboardError("Gemini returned an empty whiteboard response. Please try again.")
    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError:
        # Handle accidental markdown JSON fences defensively.
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text, flags=re.I).strip()
        try:
            parsed = json.loads(cleaned)
        except json.JSONDecodeError as exc:
            logger.warning("Whiteboard JSON parse failed: %r", raw_text[:200])
            raise WhiteboardError("Could not format the whiteboard page. Please retry.") from exc

    if not isinstance(parsed, dict):
        raise WhiteboardError("Could not format the whiteboard page. Please retry.")
    title, diagram_svg, notes_md = _format_notes_from_json(parsed, id_prefix=id_prefix)
    if not diagram_svg and not notes_md:
        raise WhiteboardError("Gemini returned an incomplete whiteboard page. Please retry.")
    return title, diagram_svg, notes_md


async def generate_whiteboard_page(
    document_id: str,
    *,
    source_page: int,
    mark_text: str,
    selection: str,
    question: str,
    crop_base64: str | None,
    crop_mime: str,
    continue_from_page_id: str | None,
    user_id: str,
) -> dict:
    """Generate and persist a new deep-explanation whiteboard page for an owned document."""
    if not settings.GEMINI_API_KEY:
        raise WhiteboardError("Set GEMINI_API_KEY in backend/.env to generate whiteboard explanations.")
    doc = document_repository.load_document(document_id, user_id=user_id)
    prior_page = _get_prior_whiteboard_page(document_id, continue_from_page_id)
    effective_source_page = source_page or (prior_page["source_page"] if prior_page else 1)
    effective_source_page = max(1, min(effective_source_page, int(doc["page_count"] or 1)))
    crop = _decode_crop(crop_base64, crop_mime)
    context_text = _build_context_text(
        doc, effective_source_page, mark_text, selection, question, prior_page
    )
    prompt_label = (
        question.strip()
        or (f"Continue deeper from page {prior_page['page_index']}" if prior_page else "")
        or (mark_text.strip()[:160] if mark_text.strip() else "")
        or (selection.strip()[:160] if selection.strip() else "")
        or f"Deep explanation of PDF page {effective_source_page}"
    )

    page_id = uuid.uuid4().hex[:12]
    image_result = await _call_gemini_image(context_text, crop)
    if image_result is not None:
        title, image_blob, image_mime, notes_md = image_result
        return _save_page(
            document_id,
            page_id=page_id,
            source_page=effective_source_page,
            title=title,
            prompt=prompt_label,
            notes_md=notes_md,
            diagram_svg="",
            image_blob=image_blob,
            image_mime=image_mime,
            user_id=user_id,
        )

    title, diagram_svg, notes_md = await _call_gemini_structured_svg(
        context_text, crop, id_prefix=f"wb_{page_id}_"
    )
    return _save_page(
        document_id,
        page_id=page_id,
        source_page=effective_source_page,
        title=title,
        prompt=prompt_label,
        notes_md=notes_md,
        diagram_svg=diagram_svg,
        image_blob=None,
        image_mime=None,
        user_id=user_id,
    )


def _build_edit_context_text(
    doc: dict,
    existing_page: dict,
    instruction: str,
    *,
    has_annotated_image: bool,
) -> str:
    pages = doc.get("pages") or []
    source_page = max(1, min(int(existing_page.get("source_page") or 1), len(pages) or 1))
    page_text = ""
    for p in pages:
        if p["page"] == source_page:
            page_text = (p.get("text") or "")[:4500]
            break

    parts = [
        f"Document: {doc['filename']} (source PDF page {source_page} of {doc['page_count']})",
        f"You are EDITING an existing whiteboard page IN PLACE (White page #{existing_page['page_index']} — {existing_page.get('title') or 'Deep Explanation'}).",
    ]
    if page_text.strip():
        parts.append(f"Reference PDF page {source_page} excerpt:\n{page_text.strip()}")
    existing_svg = (existing_page.get("diagram_svg") or "").strip()
    if existing_svg:
        parts.append(f"Current diagram_svg on this White page:\n{existing_svg[:14000]}")
    existing_notes = (existing_page.get("notes_md") or "").strip()
    if existing_notes:
        parts.append(f"Current study notes on this White page:\n{existing_notes[:3000]}")
    if has_annotated_image:
        parts.append(
            "An image of the current whiteboard diagram is attached. Any bright RED hand-drawn "
            "circles, underlines, or arrows were drawn by the student to show the exact part "
            "they want redrawn or changed."
        )
    parts.append(
        "EDIT TASK: Modify or redraw THIS SAME White page in place to follow the student's edit "
        "request below. Keep accurate parts of the diagram and notes that were not asked to be "
        "removed, cleanly redraw/re-label/highlight the requested area inside viewBox 0 0 760 400 "
        "with zero overlapping text, and return the complete updated JSON with title, diagram_svg, "
        "steps, and takeaway."
    )
    parts.append(f"Student's live edit instruction:\n{instruction.strip()}")
    return "\n\n".join(parts)


async def edit_whiteboard_page(
    document_id: str,
    page_id: str,
    *,
    instruction: str,
    annotated_image_base64: str | None = None,
    annotated_image_mime: str = "image/png",
    restore_title: str | None = None,
    restore_notes_md: str | None = None,
    restore_diagram_svg: str | None = None,
    user_id: str,
) -> dict:
    """Edit an existing whiteboard page in place (or restore a prior SVG/notes snapshot)."""
    doc = document_repository.load_document(document_id, user_id=user_id)
    existing = _get_prior_whiteboard_page(document_id, page_id)
    if existing is None:
        raise KeyError("Whiteboard page not found")

    is_restore = (
        restore_title is not None
        or restore_notes_md is not None
        or restore_diagram_svg is not None
    )
    if is_restore:
        title = (restore_title if restore_title is not None else existing["title"] or "").strip() or "Deep Explanation"
        notes_md = restore_notes_md if restore_notes_md is not None else (existing["notes_md"] or "")
        diagram_svg = (
            sanitize_svg(restore_diagram_svg, id_prefix=f"wb_{page_id}_")
            if restore_diagram_svg is not None
            else (existing["diagram_svg"] or "")
        )
        return _update_page(
            document_id,
            page_id,
            title=title,
            prompt=existing["prompt"] or "",
            notes_md=notes_md,
            diagram_svg=diagram_svg,
            image_blob=None,
            image_mime=None,
            user_id=user_id,
        )

    if not settings.GEMINI_API_KEY:
        raise WhiteboardError("Set GEMINI_API_KEY in backend/.env to edit whiteboard explanations.")

    crop = _decode_crop(annotated_image_base64, annotated_image_mime)
    context_text = _build_edit_context_text(
        doc, existing, instruction, has_annotated_image=crop is not None
    )
    prompt_label = instruction.strip()[:2000] or existing["prompt"] or ""

    image_result = await _call_gemini_image(context_text, crop)
    if image_result is not None:
        title, image_blob, image_mime, notes_md = image_result
        return _update_page(
            document_id,
            page_id,
            title=title,
            prompt=prompt_label,
            notes_md=notes_md,
            diagram_svg="",
            image_blob=image_blob,
            image_mime=image_mime,
            user_id=user_id,
        )

    title, diagram_svg, notes_md = await _call_gemini_structured_svg(
        context_text, crop, id_prefix=f"wb_{page_id}_"
    )
    return _update_page(
        document_id,
        page_id,
        title=title,
        prompt=prompt_label,
        notes_md=notes_md,
        diagram_svg=diagram_svg,
        image_blob=None,
        image_mime=None,
        user_id=user_id,
    )
