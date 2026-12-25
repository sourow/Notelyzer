"""Generate, sanitize, and persist illustrated handwritten AI whiteboard explanation pages."""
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

_VALID_LAYOUTS = {
    "diagram_left_values_right",
    "diagram_left_note_right",
    "diagram_bullets_divider_note",
    "notes_left_boxes_right",
}

_FALLBACK_WHITEBOARD_MODEL = "models/gemini-3.1-flash-lite"

_WHITEBOARD_SYSTEM = (
    "You are an expert teacher writing ONE complete, neat, handwritten student study notebook page "
    "in royal-blue ballpoint pen ink (#23469e) on cream paper to explain a concept deeply. "
    "Return ONLY valid JSON with exact keys:\n"
    '{"title": string, "sections": [{"number": int, "heading": string, '
    '"layout": "diagram_left_values_right"|"diagram_left_note_right"|"diagram_bullets_divider_note"|"notes_left_boxes_right", '
    '"diagram_svg": string, "bullets": [string], "right_heading": string, '
    '"right_bullets": [string], "right_note": string, "summary": string}], '
    '"boxes": [{"heading": string, "body": string, "bullets": [string]}]}.\n'
    "Page structure rules (follow this exact handwritten notebook progression):\n"
    "- Write 4 to 5 numbered sections (1, 2, 3, 4, 5) forming a full, structured study sheet:\n"
    "  * Section 1 (layout='diagram_left_values_right'): Given problem/system diagram on the left + "
    "underlined right_heading ('Given values:' or 'Key definitions:') with stacked right_bullets on the right.\n"
    "  * Section 2 (layout='diagram_left_note_right'): Simplified / redrawn / decomposed diagram on the left + "
    "short crisp right_note paragraph explaining how the system works.\n"
    "  * Sections 3 & 4 (layout='diagram_bullets_divider_note'): Two contrasting states, operating modes, or worked cases "
    "(e.g., OFF/Cutoff vs ON/Saturation, DC vs AC, Case 1 vs Case 2, Before vs After). "
    "Include a focused diagram_svg on the left, bulleted equations/calculations in bullets (middle), "
    "and conceptual intuition or resulting values in right_bullets/right_note (rendered beside a vertical blue pen divider).\n"
    "  * Final Section (layout='notes_left_boxes_right'): Synthesis / power / final calculation bullets + summary sentence on the left "
    "(diagram_svg=''), paired automatically with the 2 boxed callouts in 'boxes' on the right.\n"
    "- Include 2 crisp callout boxes in 'boxes':\n"
    "  1. {'heading': 'Conclusion:', 'body': '2-3 concise sentences summarizing the core concept.', 'bullets': []}\n"
    "  2. {'heading': 'Remark:', 'body': '', 'bullets': ['2-3 practical insights, assumptions, or PDF-grounded caveats.']}\n"
    "Strict SVG drawing rules (blue ballpoint pen sketch aesthetic):\n"
    "- Every non-empty diagram_svg MUST be a self-contained <svg viewBox=\"0 0 380 220\" xmlns=\"http://www.w3.org/2000/svg\">.\n"
    "- Draw ONLY in royal-blue ballpoint pen ink (#23469e) on a transparent background (NO colorful fills or dashboard boxes unless the student asks for another color).\n"
    "- Use stroke=\"#23469e\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\" fill=\"none\" for wires, resistor zig-zags, "
    "transistor circles/arrows, axes, curves, vectors, nodes, and ground hatches.\n"
    "- Use crisp open terminal circles (fill=\"#f3f0e8\" stroke=\"#23469e\" stroke-width=\"1.8\") and small arrowheads via <defs><marker id=\"arrow\" ...>.\n"
    "- Label every component, terminal, and value cleanly with <text fill=\"#23469e\" font-family=\"Kalam, 'Segoe Print', cursive\" font-size=\"14\">. "
    "Keep all coordinates strictly inside x: 14..366, y: 14..206 with generous spacing so NO text label EVER overlaps any line or symbol.\n"
    "- Never include <script>, <style>, <foreignObject>, or external URLs.\n"
    "Math & grounding rules:\n"
    "- Use clean LaTeX $...$ for equations/subscripts/units (e.g. $V_{CC} = 12\\,\\text{V}$, $R_S = 600\\,\\text{k}\\Omega$, "
    "$I_C(\\text{sat}) \\approx 3.93\\,\\text{mA}$, $\\beta = 145$) and escape all backslashes inside JSON strings (\\\\frac, \\\\approx, \\\\Omega, \\\\mu, \\\\text).\n"
    "- Ground every number, formula, and term strictly in the provided PDF page and marked crop."
)

_IMAGE_WHITEBOARD_PROMPT = (
    "Create a crisp, realistic photographed student study notebook sheet on warm cream paper written entirely "
    "in neat royal-blue ballpoint pen ink (#23469e). Include a full-width underlined title at top, 4 to 5 numbered "
    "underlined sections with hand-drawn blue-ink diagrams on the left, bulleted equations and vertical blue pen "
    "dividers with concise explanations on the right, and two blue-bordered rectangular Conclusion and Remark boxes "
    "at the bottom right."
)


class WhiteboardError(RuntimeError):
    """Client-safe error when whiteboard generation cannot complete."""


def sanitize_svg(
    raw_svg: str | None,
    *,
    id_prefix: str = "",
    default_viewbox: str = "0 0 760 400",
) -> str:
    """Strictly allowlist safe SVG geometry/text elements and attributes.

    When id_prefix is provided, namespaces every id and url(#id) reference
    idempotently so multiple stacked whiteboard sheets and sections never collide.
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
        sanitized.set("viewBox", default_viewbox)
    sanitized.set("xmlns", "http://www.w3.org/2000/svg")
    sanitized.attrib.pop("width", None)
    sanitized.attrib.pop("height", None)
    return ET.tostring(sanitized, encoding="unicode")


def _clean_str_list(items, *, limit: int = 8, max_len: int = 420) -> list[str]:
    if not isinstance(items, list):
        return []
    out: list[str] = []
    for item in items:
        s = str(item or "").strip()
        if s:
            out.append(s[:max_len])
        if len(out) >= limit:
            break
    return out


def _sanitize_notebook_structure(
    raw_sections, raw_boxes, *, id_prefix: str = ""
) -> tuple[list[dict], list[dict]]:
    clean_sections: list[dict] = []
    if isinstance(raw_sections, list):
        for idx, sec in enumerate(raw_sections[:8], start=1):
            if not isinstance(sec, dict):
                continue
            raw_num = sec.get("number")
            try:
                num = int(raw_num) if raw_num is not None else idx
            except (TypeError, ValueError):
                num = idx
            num = max(1, min(num, 30))
            heading = str(sec.get("heading") or f"Section {num}").strip()[:200]
            svg = sanitize_svg(
                sec.get("diagram_svg"),
                id_prefix=f"{id_prefix}s{idx}_" if id_prefix else "",
                default_viewbox="0 0 380 220",
            )
            bullets = _clean_str_list(sec.get("bullets"), limit=10)
            right_heading = str(sec.get("right_heading") or "").strip()[:120]
            right_bullets = _clean_str_list(sec.get("right_bullets"), limit=10)
            right_note = str(sec.get("right_note") or "").strip()[:1200]
            summary = str(sec.get("summary") or "").strip()[:1200]
            layout = str(sec.get("layout") or "").strip()
            if layout not in _VALID_LAYOUTS:
                if svg and bullets and (right_note or right_bullets):
                    layout = "diagram_bullets_divider_note"
                elif svg and (right_heading or right_bullets):
                    layout = "diagram_left_values_right"
                elif svg:
                    layout = "diagram_left_note_right"
                else:
                    layout = "notes_left_boxes_right"
            if not any([svg, bullets, right_bullets, right_note, summary]):
                continue
            clean_sections.append({
                "number": num,
                "heading": heading,
                "layout": layout,
                "diagram_svg": svg,
                "bullets": bullets,
                "right_heading": right_heading,
                "right_bullets": right_bullets,
                "right_note": right_note,
                "summary": summary,
            })

    clean_boxes: list[dict] = []
    if isinstance(raw_boxes, list):
        for box in raw_boxes[:4]:
            if not isinstance(box, dict):
                continue
            heading = str(box.get("heading") or "Note:").strip()[:120]
            body = str(box.get("body") or "").strip()[:1200]
            bullets = _clean_str_list(box.get("bullets"), limit=8)
            if not body and not bullets:
                continue
            clean_boxes.append({"heading": heading, "body": body, "bullets": bullets})
    return clean_sections, clean_boxes


def _sections_to_notes_md(sections: list[dict], boxes: list[dict]) -> str:
    blocks: list[str] = []
    for sec in sections:
        lines = [f"### {sec['number']}. {sec['heading']}"]
        for b in sec.get("bullets") or []:
            lines.append(f"- {b}")
        if sec.get("right_heading"):
            lines.append(f"**{sec['right_heading']}**")
        for rb in sec.get("right_bullets") or []:
            lines.append(f"- {rb}")
        if sec.get("right_note"):
            lines.append(sec["right_note"])
        if sec.get("summary"):
            lines.append(sec["summary"])
        blocks.append("\n".join(lines))
    for box in boxes:
        lines = [f"**{box['heading']}**"]
        if box.get("body"):
            lines.append(box["body"])
        for b in box.get("bullets") or []:
            lines.append(f"- {b}")
        blocks.append("\n".join(lines))
    return "\n\n".join(blocks).strip()


def _parse_sections_json(raw: str | None) -> tuple[list[dict], list[dict]]:
    if not raw or not isinstance(raw, str):
        return [], []
    try:
        parsed = json.loads(raw)
    except ValueError:
        return [], []
    if not isinstance(parsed, dict):
        return [], []
    sections = parsed.get("sections") if isinstance(parsed.get("sections"), list) else []
    boxes = parsed.get("boxes") if isinstance(parsed.get("boxes"), list) else []
    return sections, boxes


def _row_to_response(row) -> dict:
    has_image = bool(row["image_blob"] and row["image_mime"])
    doc_id = row["document_id"]
    page_id = row["id"]
    raw_sections_json = row["sections_json"] if "sections_json" in row.keys() else ""
    sections, boxes = _parse_sections_json(raw_sections_json)
    return {
        "id": page_id,
        "document_id": doc_id,
        "page_index": int(row["page_index"]),
        "source_page": int(row["source_page"]),
        "title": row["title"] or "",
        "prompt": row["prompt"] or "",
        "notes_md": row["notes_md"] or "",
        "diagram_svg": row["diagram_svg"] or "",
        "sections": sections,
        "boxes": boxes,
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
                      notes_md, diagram_svg, sections_json,
                      (image_blob IS NOT NULL) AS image_blob,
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
                      notes_md, diagram_svg, sections_json,
                      (image_blob IS NOT NULL) AS image_blob,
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
    sections_json: str,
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
                   sections_json = ?, image_blob = ?, image_mime = ?
               WHERE id = ? AND document_id = ?""",
            (
                title[:240],
                prompt[:2000],
                notes_md[:12000],
                diagram_svg[:60000],
                sections_json[:120000],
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
                      notes_md, diagram_svg, sections_json,
                      (image_blob IS NOT NULL) AS image_blob,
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
    sections_json: str,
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
                notes_md, diagram_svg, sections_json, image_blob, image_mime, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                page_id,
                document_id,
                next_index,
                int(source_page),
                title[:240],
                prompt[:2000],
                notes_md[:12000],
                diagram_svg[:60000],
                sections_json[:120000],
                image_blob,
                image_mime,
                now,
            ),
        )
        row = connection.execute(
            """SELECT id, document_id, page_index, source_page, title, prompt,
                      notes_md, diagram_svg, sections_json,
                      (image_blob IS NOT NULL) AS image_blob,
                      image_mime, created_at
               FROM whiteboard_pages WHERE id = ?""",
            (page_id,),
        ).fetchone()
    return _row_to_response(row)


def _format_notes_from_json(parsed: dict, *, id_prefix: str = "") -> tuple[str, str, str, str]:
    """Parse either the multi-section handwritten notebook JSON or legacy single-diagram JSON."""
    title = str(parsed.get("title") or "Deep Explanation").strip()[:200]

    raw_sections = parsed.get("sections")
    raw_boxes = parsed.get("boxes")
    if isinstance(raw_sections, list) and raw_sections:
        clean_sections, clean_boxes = _sanitize_notebook_structure(
            raw_sections, raw_boxes, id_prefix=id_prefix
        )
        if clean_sections:
            primary_svg = next(
                (s["diagram_svg"] for s in clean_sections if s.get("diagram_svg")), ""
            )
            notes_md = _sections_to_notes_md(clean_sections, clean_boxes)
            sections_json = json.dumps(
                {"sections": clean_sections, "boxes": clean_boxes}, ensure_ascii=False
            )
            return title, primary_svg, notes_md, sections_json

    # Legacy single-diagram fallback shape (supports older mocks/responses cleanly).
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
    return title, diagram_svg, notes_md, ""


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
        prior_sections, _ = _parse_sections_json(prior_page.get("sections_json"))
        next_sec_num = max((int(s.get("number") or 0) for s in prior_sections), default=0) + 1
        numbering_hint = (
            f"Continue section numbering starting from {next_sec_num}. "
            if next_sec_num > 1
            else ""
        )
        parts.append(
            f"Previous whiteboard page (#{prior_page['page_index']} — {prior_page['title']}):\n"
            f"{prior_focus}"
            f"{prior_page['notes_md'][:2500]}\n\n"
            f"Continue deeper on a NEW handwritten notebook page below the previous page. "
            f"{numbering_hint}Do NOT repeat the previous page—go deeper with fresh blue-ink diagrams "
            "(e.g., worked numerical example, alternative operating cases, design edge cases, or common mistakes)."
        )
    if question.strip():
        parts.append(f"Student's specific request:\n{question.strip()}")
    else:
        parts.append(
            "Student's request: Explain this marked section deeply as a complete 4-to-5-section "
            "blue-ballpoint handwritten study sheet with per-section diagrams, worked steps, "
            "Conclusion, and Remark boxes."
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
                logger.warning("Whiteboard image model %s returned HTTP %s; falling back to handwritten notebook", model, resp.status_code)
                return None
            data = resp.json()
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("Whiteboard image model failed (%s); falling back to handwritten notebook", exc)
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
) -> tuple[str, str, str, str]:
    primary = settings.WHITEBOARD_MODEL.strip() or "models/gemini-3-flash-preview"
    if not primary.startswith("models/"):
        primary = f"models/{primary}"
    models_to_try = [primary]
    if primary != _FALLBACK_WHITEBOARD_MODEL:
        models_to_try.append(_FALLBACK_WHITEBOARD_MODEL)

    user_parts: list[dict] = [{"text": context_text}]
    if crop:
        b64, mime = crop
        user_parts.append({"inlineData": {"mimeType": mime, "data": b64}})
    payload = {
        "systemInstruction": {"parts": [{"text": _WHITEBOARD_SYSTEM}]},
        "contents": [{"role": "user", "parts": user_parts}],
        "generationConfig": {
            "temperature": 0.2,
            "maxOutputTokens": 8192,
            "responseMimeType": "application/json",
            "thinkingConfig": {"thinkingBudget": 0},
        },
    }

    data = None
    used_model = primary
    for idx, model in enumerate(models_to_try):
        url = f"https://generativelanguage.googleapis.com/v1beta/{model}:generateContent"
        has_fallback = idx + 1 < len(models_to_try)
        try:
            async with httpx.AsyncClient(timeout=settings.WHITEBOARD_TIMEOUT_SECONDS) as client:
                resp = await client.post(
                    url,
                    headers={"x-goog-api-key": settings.GEMINI_API_KEY},
                    json=payload,
                )
                if resp.status_code != 200:
                    logger.warning("Whiteboard model %s returned HTTP %s", model, resp.status_code)
                    if has_fallback and resp.status_code in {429, 500, 502, 503, 504}:
                        continue
                    raise WhiteboardError("Gemini could not sketch the whiteboard right now. Please try again.")
                data = resp.json()
                used_model = model
                break
        except WhiteboardError:
            raise
        except (httpx.HTTPError, ValueError) as exc:
            logger.warning("Whiteboard request failed on %s: %s", model, exc)
            if has_fallback:
                continue
            raise WhiteboardError("Could not reach Gemini for deep explanation. Please retry.") from exc

    if not isinstance(data, dict):
        raise WhiteboardError("Could not reach Gemini for deep explanation. Please retry.")

    candidate = data.get("candidates", [{}])[0]
    finish_reason = candidate.get("finishReason")
    if finish_reason and finish_reason != "STOP":
        logger.warning("Whiteboard model %s finished with reason=%r", used_model, finish_reason)
    parts = candidate.get("content", {}).get("parts", [])
    raw_text = "".join(p.get("text", "") for p in parts if isinstance(p.get("text"), str)).strip()
    if not raw_text:
        raise WhiteboardError("Gemini returned an empty whiteboard response. Please try again.")
    try:
        parsed = json.loads(raw_text)
    except json.JSONDecodeError:
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text, flags=re.I).strip()
        try:
            parsed = json.loads(cleaned)
        except json.JSONDecodeError as exc:
            logger.warning("Whiteboard JSON parse failed: %r", raw_text[:200])
            raise WhiteboardError("Could not format the whiteboard page. Please retry.") from exc

    if not isinstance(parsed, dict):
        raise WhiteboardError("Could not format the whiteboard page. Please retry.")
    title, diagram_svg, notes_md, sections_json = _format_notes_from_json(
        parsed, id_prefix=id_prefix
    )
    if not diagram_svg and not notes_md and not sections_json:
        raise WhiteboardError("Gemini returned an incomplete whiteboard page. Please retry.")
    return title, diagram_svg, notes_md, sections_json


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
    """Generate and persist a new handwritten whiteboard explanation page for an owned document."""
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
            sections_json="",
            image_blob=image_blob,
            image_mime=image_mime,
            user_id=user_id,
        )

    title, diagram_svg, notes_md, sections_json = await _call_gemini_structured_svg(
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
        sections_json=sections_json,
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
    target_section: int | None = None,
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
        f"You are EDITING an existing handwritten White page IN PLACE (White page #{existing_page['page_index']} — {existing_page.get('title') or 'Deep Explanation'}).",
    ]
    if page_text.strip():
        parts.append(f"Reference PDF page {source_page} excerpt:\n{page_text.strip()}")

    existing_sections_raw = (existing_page.get("sections_json") or "").strip()
    if existing_sections_raw:
        parts.append(f"Current structured notebook JSON on this White page:\n{existing_sections_raw[:22000]}")
    else:
        existing_svg = (existing_page.get("diagram_svg") or "").strip()
        if existing_svg:
            parts.append(f"Current diagram_svg on this White page:\n{existing_svg[:14000]}")
        existing_notes = (existing_page.get("notes_md") or "").strip()
        if existing_notes:
            parts.append(f"Current study notes on this White page:\n{existing_notes[:3000]}")

    if target_section is not None:
        parts.append(
            f"TARGETED MARK: The student drew a red pen mark over Section #{target_section} on this handwritten sheet. "
            f"Focus your visual/mathematical edits on Section #{target_section} (and update Conclusion/Remark if values change) "
            "while keeping untouched sections accurate and intact."
        )
    if has_annotated_image:
        parts.append(
            "An image of the diagram with the student's RED hand-drawn circles, underlines, or arrows is attached "
            "showing the exact region they want redrawn or changed."
        )
    parts.append(
        "EDIT TASK: Modify or redraw THIS SAME handwritten White page in place to follow the student's edit "
        "request below. Keep the royal-blue ballpoint pen (#23469e) notebook aesthetic and all accurate sections "
        "not asked to change, and return the complete updated JSON with title, sections, and boxes."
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
    target_section: int | None = None,
    restore_title: str | None = None,
    restore_notes_md: str | None = None,
    restore_diagram_svg: str | None = None,
    restore_sections_json: str | None = None,
    user_id: str,
) -> dict:
    """Edit an existing whiteboard page in place (or restore a prior snapshot)."""
    doc = document_repository.load_document(document_id, user_id=user_id)
    existing = _get_prior_whiteboard_page(document_id, page_id)
    if existing is None:
        raise KeyError("Whiteboard page not found")

    is_restore = (
        restore_title is not None
        or restore_notes_md is not None
        or restore_diagram_svg is not None
        or restore_sections_json is not None
    )
    if is_restore:
        title = (restore_title if restore_title is not None else existing["title"] or "").strip() or "Deep Explanation"
        sections_json = existing.get("sections_json") or ""
        notes_md = restore_notes_md if restore_notes_md is not None else (existing["notes_md"] or "")
        diagram_svg = (
            sanitize_svg(restore_diagram_svg, id_prefix=f"wb_{page_id}_")
            if restore_diagram_svg is not None
            else (existing["diagram_svg"] or "")
        )
        if restore_sections_json is not None:
            raw_secs, raw_boxes = _parse_sections_json(restore_sections_json)
            clean_secs, clean_boxes = _sanitize_notebook_structure(
                raw_secs, raw_boxes, id_prefix=f"wb_{page_id}_"
            )
            if clean_secs:
                sections_json = json.dumps(
                    {"sections": clean_secs, "boxes": clean_boxes}, ensure_ascii=False
                )
                if restore_diagram_svg is None:
                    diagram_svg = next(
                        (s["diagram_svg"] for s in clean_secs if s.get("diagram_svg")), ""
                    )
                if restore_notes_md is None:
                    notes_md = _sections_to_notes_md(clean_secs, clean_boxes)
            else:
                sections_json = ""
        return _update_page(
            document_id,
            page_id,
            title=title,
            prompt=existing["prompt"] or "",
            notes_md=notes_md,
            diagram_svg=diagram_svg,
            sections_json=sections_json,
            image_blob=None,
            image_mime=None,
            user_id=user_id,
        )

    if not settings.GEMINI_API_KEY:
        raise WhiteboardError("Set GEMINI_API_KEY in backend/.env to edit whiteboard explanations.")

    crop = _decode_crop(annotated_image_base64, annotated_image_mime)
    context_text = _build_edit_context_text(
        doc,
        existing,
        instruction,
        has_annotated_image=crop is not None,
        target_section=target_section,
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
            sections_json="",
            image_blob=image_blob,
            image_mime=image_mime,
            user_id=user_id,
        )

    title, diagram_svg, notes_md, sections_json = await _call_gemini_structured_svg(
        context_text, crop, id_prefix=f"wb_{page_id}_"
    )
    return _update_page(
        document_id,
        page_id,
        title=title,
        prompt=prompt_label,
        notes_md=notes_md,
        diagram_svg=diagram_svg,
        sections_json=sections_json,
        image_blob=None,
        image_mime=None,
        user_id=user_id,
    )
