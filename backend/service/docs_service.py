"""Persistence, visibility control, team avatars, and live telemetry for /docs."""
from __future__ import annotations

import re
import time
import uuid
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit

import httpx
from fastapi import FastAPI
from fastapi.routing import APIRoute
from PIL import Image, ImageOps

from config import settings
from models.docs import TeamMemberOut, format_iso_utc, parse_iso_utc
from service import db, term_helper

MAX_AVATAR_BYTES = 5 * 1024 * 1024
MAX_AVATAR_PIXELS = 16_000_000
AVATAR_SIZE = (256, 256)
DEFAULT_TAGLINE = "Read, mark, and ask questions right on the page."
_OLLAMA_PROBE_TTL_SECONDS = 10.0
_ollama_cache: dict[str, tuple[float, bool]] = {}

_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")

DEFAULT_SECTIONS: tuple[dict[str, Any], ...] = (
    {
        "slug": "hero",
        "title": "Notelyzer",
        "subtitle": "YC-Style Product Overview",
        "body": (
            "Notelyzer is a personal study workspace where students open a PDF or photo of their notes, "
            "circle a confusing step, talk or type with a live AI tutor grounded in the exact page and mark "
            "in view, and generate editable handwritten blue-ink study sheets right beside the document."
        ),
        "sort_order": 1,
    },
    {
        "slug": "problem",
        "title": "The Problem",
        "subtitle": "Context breaks every time a learner leaves the page",
        "body": (
            "Copying paragraphs into a separate chatbot strips out diagrams, handwritten work, and exact "
            "page coordinates.\n\n"
            "• Voice tutors frequently interrupt while students are still reading or circling a step.\n"
            "• Scanned worksheets and multi-page PDFs force learners to re-explain where they are.\n"
            "• Text-only AI answers rarely match the visual diagrams and step-by-step notebook layout students actually study from."
        ),
        "sort_order": 2,
    },
    {
        "slug": "solution",
        "title": "The Solution",
        "subtitle": "Silent evidence capture paired with live tutoring & handwritten White pages",
        "body": (
            "Notelyzer keeps the continuous-scroll document, per-page ink marks, AI tutor, and visual notebook on one calm workspace.\n\n"
            "• Selecting text, drawing with the pen or highlighter, undoing, and scrolling update workspace "
            "context quietly (450 ms scroll debounce) without triggering unsolicited replies.\n"
            "• Asking a question or speaking over Gemini Live binds the visible page image, nearby text, "
            "selection, composite ink crop, and 5-chat study memory to that turn.\n"
            "• Clicking Explain deeply (or asking aloud) generates a structured royal-blue ballpoint handwritten "
            "study sheet with progressive SVG sketching, full-sheet red-pen markup, live voice/typed editing, and 1-click Undo."
        ),
        "sort_order": 3,
    },
    {
        "slug": "product",
        "title": "Product Capabilities",
        "subtitle": "What works right now in this repository",
        "body": (
            "• Private accounts (PBKDF2-SHA256 + opaque HttpOnly cookies) with a collapsible Study Sessions sidebar and persistent chat history.\n"
            "• PDF, JPEG, PNG, and WebP upload up to 50 MB stored as 1 MiB SHA-256 chunks in WAL SQLite.\n"
            "• Continuous vertical PDF.js 4.10.38 stack with lazy virtualization, smooth zoom, touch selection, and per-page ink persistence.\n"
            "• Handwritten Blue-Ink White Page mode (PDF | White page): 4–5 section cream notebook sheets with offline Kalam font, XML-sanitized blue-ink SVGs, KaTeX math, Conclusion/Remark boxes, stacked follow-up pages, red-pen Draw on note, and live Gemini voice editing.\n"
            "• Gemini Live voice & typed tutoring via single-use constrained tokens + fine-tuned loopback Ollama (study-evidence:latest) for exact-offset source lookups and 5-chat rolling study memory."
        ),
        "sort_order": 4,
    },
    {
        "slug": "market",
        "title": "Who It Serves",
        "subtitle": "Focused initially on STEM & exam-prep learners",
        "body": (
            "Students working through dense PDF lecture decks, circuit/physics problem sets, lab manuals, and photographed "
            "handwritten derivations benefit most from spatially grounded tutoring and visual study sheets.\n\n"
            "The same document-first pattern expands naturally to independent learners, tutoring centers, "
            "and technical teams reviewing annotated specs."
        ),
        "sort_order": 5,
    },
    {
        "slug": "traction",
        "title": "Benchmark & Evidence",
        "subtitle": "Measured local fine-tuning pilot (LiquidAI LFM2.5-1.2B-Instruct)",
        "body": (
            "Optional local AI runs our multi-task fine-tuned LiquidAI LFM2.5-1.2B-Instruct (LoRA, Q4_K_M, "
            "Round 4 Epoch 2) on loopback Ollama as study-evidence:latest.\n\n"
            "• Term extraction pilot (26 unseen cases): 21/26 (80.77%) vs. 1/26 (3.85%) base model; 12/12 (100%) clean abstentions; 0 invalid outputs; 1.151 s median CPU inference.\n"
            "• Round 4 multi-task upgrade: adds strict 4-line rolling 5-chat conversation memory (Topics / Struggles / Resolved / Next) persisted per document in SQLite.\n"
            "• Live White Page engine: Gemini 3 Flash Preview generates 5-section handwritten blue-ink study sheets with sanitized SVGs and KaTeX math in ~10–12 s."
        ),
        "sort_order": 6,
    },
    {
        "slug": "business_model",
        "title": "Operating Model",
        "subtitle": "Lean local-first architecture with clear unit economics",
        "body": (
            "Account storage, chunking, PDF rendering, handwriting fonts, and optional local term/memory models run on minimal "
            "compute with SQLite WAL persistence.\n\n"
            "• Free tier: local continuous-scroll reader, per-page annotations, and persistent document library.\n"
            "• Pro / Study tier: Gemini Live voice tutoring, handwritten White page generation & live editing, and rolling memory.\n"
            "• Campus / Team tier: shared workspaces with admin-controlled documentation & retention."
        ),
        "sort_order": 7,
    },
    {
        "slug": "roadmap",
        "title": "Roadmap",
        "subtitle": "Next steps beyond the current single-workspace build",
        "body": (
            "• One-click PDF / PNG export for multi-page handwritten White page notebooks.\n"
            "• Expand local term-extraction and 5-chat study-memory benchmarks beyond the initial pilot.\n"
            "• Add optional OCR indexing for handwritten photos and scanned problem sets.\n"
            "• Support cross-document search and keep private user documents strictly isolated from public hubs and logs."
        ),
        "sort_order": 8,
    },
)


class AvatarError(ValueError):
    """Raised when a team avatar upload is oversized or unreadable."""


class InvalidSlugError(ValueError):
    """Raised when a section slug does not match safe URL rules."""


def validate_slug(slug: str) -> str:
    cleaned = slug.strip().lower()
    if not _SLUG_RE.fullmatch(cleaned):
        raise InvalidSlugError("Slug must use lowercase letters, numbers, '-' or '_' (max 64 chars)")
    return cleaned


def _record_event(connection, event_type: str, summary: str, now: float | None = None) -> None:
    ts = time.time() if now is None else now
    connection.execute(
        "INSERT INTO docs_events(event_type, summary, created_at) VALUES (?, ?, ?)",
        (event_type, summary[:200], ts),
    )


def ensure_seeded() -> None:
    """Idempotently seed default /docs settings and 8 YC-style sections."""
    now = time.time()
    default_enabled = 1 if settings.DOCS_ENABLED_DEFAULT else 0
    with db.transaction() as connection:
        connection.execute(
            """INSERT OR IGNORE INTO docs_settings(
                id, is_enabled, visible_from, visible_until, product_tagline, updated_at
            ) VALUES (1, ?, NULL, NULL, ?, ?)""",
            (default_enabled, DEFAULT_TAGLINE, now),
        )
        for section in DEFAULT_SECTIONS:
            connection.execute(
                """INSERT OR IGNORE INTO docs_sections(
                    slug, title, subtitle, body, sort_order, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?)""",
                (
                    section["slug"],
                    section["title"],
                    section["subtitle"],
                    section["body"],
                    section["sort_order"],
                    now,
                ),
            )


def is_admin_user(user: dict | None) -> bool:
    """Return True if user matches DOCS_ADMIN_EMAIL, or earliest user when unset."""
    if not user or not user.get("id"):
        return False
    configured = settings.DOCS_ADMIN_EMAIL.strip().casefold()
    if configured:
        return str(user.get("email", "")).strip().casefold() == configured
    with db.transaction() as connection:
        first = connection.execute(
            "SELECT id FROM users ORDER BY created_at ASC, rowid ASC LIMIT 1"
        ).fetchone()
    return first is not None and first["id"] == user["id"]


def evaluate_visibility(settings_row: dict, now_utc: datetime | None = None) -> tuple[str, bool]:
    """Return (status, is_publicly_visible) for the current UTC instant."""
    if not settings_row.get("is_enabled"):
        return "disabled", False
    now = datetime.now(timezone.utc) if now_utc is None else now_utc.astimezone(timezone.utc)
    start = parse_iso_utc(settings_row.get("visible_from"))
    end = parse_iso_utc(settings_row.get("visible_until"))
    if start is not None and now < start:
        return "scheduled_upcoming", False
    if end is not None and now > end:
        return "scheduled_expired", False
    if start is not None or end is not None:
        return "scheduled_active", True
    return "public", True


def get_settings() -> dict[str, Any]:
    ensure_seeded()
    with db.transaction() as connection:
        row = connection.execute("SELECT * FROM docs_settings WHERE id = 1").fetchone()
    return {
        "is_enabled": bool(row["is_enabled"]),
        "visible_from": row["visible_from"],
        "visible_until": row["visible_until"],
        "product_tagline": row["product_tagline"] or DEFAULT_TAGLINE,
        "updated_at": float(row["updated_at"]),
    }


def get_visibility_payload(now_utc: datetime | None = None) -> dict[str, Any]:
    current = get_settings()
    status, is_public = evaluate_visibility(current, now_utc)
    return {
        "status": status,
        "is_public": is_public,
        "is_enabled": current["is_enabled"],
        "visible_from": current["visible_from"],
        "visible_until": current["visible_until"],
        "product_tagline": current["product_tagline"],
        "updated_at": current["updated_at"],
    }


def update_settings(
    *,
    is_enabled: bool,
    visible_from: str | None,
    visible_until: str | None,
    product_tagline: str | None,
) -> dict[str, Any]:
    ensure_seeded()
    now = time.time()
    with db.transaction() as connection:
        existing = connection.execute(
            "SELECT product_tagline FROM docs_settings WHERE id = 1"
        ).fetchone()
        tagline = (
            product_tagline.strip()
            if product_tagline is not None
            else (existing["product_tagline"] if existing else DEFAULT_TAGLINE)
        )
        connection.execute(
            """UPDATE docs_settings
               SET is_enabled=?, visible_from=?, visible_until=?, product_tagline=?, updated_at=?
               WHERE id = 1""",
            (int(is_enabled), visible_from, visible_until, tagline, now),
        )
        state = "ON" if is_enabled else "OFF"
        window = " (scheduled)" if (is_enabled and (visible_from or visible_until)) else ""
        _record_event(connection, "visibility_updated", f"Docs visibility set to {state}{window}", now)
    return get_visibility_payload()


def list_sections() -> list[dict[str, Any]]:
    ensure_seeded()
    with db.transaction() as connection:
        rows = connection.execute(
            "SELECT slug, title, subtitle, body, sort_order, updated_at "
            "FROM docs_sections ORDER BY sort_order ASC, slug ASC"
        ).fetchall()
    return [
        {
            "slug": row["slug"],
            "title": row["title"],
            "subtitle": row["subtitle"],
            "body": row["body"],
            "sort_order": int(row["sort_order"]),
            "updated_at": float(row["updated_at"]),
        }
        for row in rows
    ]


def upsert_section(
    slug: str,
    *,
    title: str,
    subtitle: str,
    body: str,
    sort_order: int | None = None,
) -> dict[str, Any]:
    safe_slug = validate_slug(slug)
    ensure_seeded()
    now = time.time()
    with db.transaction() as connection:
        existing = connection.execute(
            "SELECT sort_order FROM docs_sections WHERE slug = ?",
            (safe_slug,),
        ).fetchone()
        if sort_order is not None:
            order = sort_order
        elif existing is not None:
            order = int(existing["sort_order"])
        else:
            max_row = connection.execute(
                "SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM docs_sections"
            ).fetchone()
            order = int(max_row["max_order"]) + 1
        connection.execute(
            """INSERT INTO docs_sections(slug, title, subtitle, body, sort_order, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)
               ON CONFLICT(slug) DO UPDATE SET
                 title = excluded.title,
                 subtitle = excluded.subtitle,
                 body = excluded.body,
                 sort_order = excluded.sort_order,
                 updated_at = excluded.updated_at""",
            (safe_slug, title, subtitle, body, order, now),
        )
        _record_event(connection, "section_updated", f"Pitch section '{safe_slug}' updated", now)
    return {
        "slug": safe_slug,
        "title": title,
        "subtitle": subtitle,
        "body": body,
        "sort_order": order,
        "updated_at": now,
    }


def reset_sections() -> list[dict[str, Any]]:
    ensure_seeded()
    now = time.time()
    with db.transaction() as connection:
        connection.execute("DELETE FROM docs_sections")
        for section in DEFAULT_SECTIONS:
            connection.execute(
                """INSERT INTO docs_sections(slug, title, subtitle, body, sort_order, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?)""",
                (
                    section["slug"],
                    section["title"],
                    section["subtitle"],
                    section["body"],
                    section["sort_order"],
                    now,
                ),
            )
        _record_event(connection, "sections_reset", "Pitch deck sections reset to defaults", now)
    return list_sections()


def process_team_avatar(raw_bytes: bytes) -> tuple[bytes, str]:
    """Validate and center-crop a team photo into a 256x256 stripped JPEG."""
    if not raw_bytes:
        raise AvatarError("Avatar file is empty.")
    if len(raw_bytes) > MAX_AVATAR_BYTES:
        raise AvatarError("Avatar image must be 5 MB or smaller.")
    try:
        with Image.open(BytesIO(raw_bytes)) as img:
            if (img.format or "").upper() not in {"JPEG", "PNG", "WEBP"}:
                raise AvatarError("Avatar must be a JPEG, PNG, or WebP image.")
            width, height = img.size
            if width <= 0 or height <= 0 or width * height > MAX_AVATAR_PIXELS:
                raise AvatarError("Avatar image dimensions exceed the safety limit.")
            transposed = ImageOps.exif_transpose(img)
            fitted = ImageOps.fit(
                transposed.convert("RGB"),
                AVATAR_SIZE,
                method=Image.Resampling.LANCZOS,
            )
            buffer = BytesIO()
            fitted.save(buffer, format="JPEG", quality=85, optimize=True)
            return buffer.getvalue(), "image/jpeg"
    except AvatarError:
        raise
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError) as exc:
        raise AvatarError("Corrupt or unreadable avatar image.") from exc


def _row_to_team(row) -> dict[str, Any]:
    has_avatar = bool(row["has_avatar"])
    updated_at = float(row["updated_at"])
    return TeamMemberOut(
        id=row["id"],
        name=row["name"],
        role=row["role"],
        email=row["email"],
        bio=row["bio"],
        has_avatar=has_avatar,
        avatar_url=(
            f"/api/docs-hub/team/{row['id']}/avatar?v={int(updated_at * 1000)}"
            if has_avatar
            else None
        ),
        sort_order=int(row["sort_order"]),
    ).model_dump()


def list_team() -> list[dict[str, Any]]:
    ensure_seeded()
    with db.transaction() as connection:
        rows = connection.execute(
            """SELECT id, name, role, email, bio, sort_order, updated_at,
                      (avatar_blob IS NOT NULL AND length(avatar_blob) > 0) AS has_avatar
               FROM docs_team
               ORDER BY sort_order ASC, created_at ASC"""
        ).fetchall()
    return [_row_to_team(row) for row in rows]


def get_team_avatar(member_id: str) -> tuple[bytes, str] | None:
    if not re.fullmatch(r"[0-9a-f]{12}", member_id):
        return None
    with db.transaction() as connection:
        row = connection.execute(
            "SELECT avatar_blob, avatar_mime FROM docs_team WHERE id = ?",
            (member_id,),
        ).fetchone()
    if row is None or not row["avatar_blob"]:
        return None
    return bytes(row["avatar_blob"]), row["avatar_mime"] or "image/jpeg"


def create_team_member(
    *,
    name: str,
    role: str,
    email: str = "",
    bio: str = "",
    sort_order: int | None = None,
    avatar_bytes: bytes | None = None,
) -> dict[str, Any]:
    clean_name = name.strip()
    clean_role = role.strip()
    if not clean_name or len(clean_name) > 100:
        raise ValueError("Name is required (max 100 characters).")
    if not clean_role or len(clean_role) > 100:
        raise ValueError("Role is required (max 100 characters).")
    clean_email = email.strip()[:200]
    clean_bio = bio.strip()[:600]
    avatar_blob, avatar_mime = (
        process_team_avatar(avatar_bytes) if avatar_bytes is not None else (None, None)
    )
    ensure_seeded()
    member_id = uuid.uuid4().hex[:12]
    now = time.time()
    with db.transaction() as connection:
        if sort_order is None:
            max_row = connection.execute(
                "SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM docs_team"
            ).fetchone()
            order = int(max_row["max_order"]) + 1
        else:
            order = max(0, min(1000, int(sort_order)))
        connection.execute(
            """INSERT INTO docs_team(
                id, name, role, email, bio, avatar_blob, avatar_mime,
                sort_order, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                member_id, clean_name, clean_role, clean_email, clean_bio,
                avatar_blob, avatar_mime, order, now, now,
            ),
        )
        _record_event(connection, "team_member_added", "Team profile added to /docs", now)
        row = connection.execute(
            """SELECT id, name, role, email, bio, sort_order, updated_at,
                      (avatar_blob IS NOT NULL AND length(avatar_blob) > 0) AS has_avatar
               FROM docs_team WHERE id = ?""",
            (member_id,),
        ).fetchone()
    return _row_to_team(row)


def update_team_member(
    member_id: str,
    *,
    name: str,
    role: str,
    email: str = "",
    bio: str = "",
    sort_order: int | None = None,
    avatar_bytes: bytes | None = None,
    remove_avatar: bool = False,
) -> dict[str, Any]:
    if not re.fullmatch(r"[0-9a-f]{12}", member_id):
        raise FileNotFoundError
    clean_name = name.strip()
    clean_role = role.strip()
    if not clean_name or len(clean_name) > 100:
        raise ValueError("Name is required (max 100 characters).")
    if not clean_role or len(clean_role) > 100:
        raise ValueError("Role is required (max 100 characters).")
    clean_email = email.strip()[:200]
    clean_bio = bio.strip()[:600]
    processed = process_team_avatar(avatar_bytes) if avatar_bytes is not None else None
    now = time.time()
    with db.transaction() as connection:
        existing = connection.execute(
            "SELECT sort_order, avatar_blob, avatar_mime FROM docs_team WHERE id = ?",
            (member_id,),
        ).fetchone()
        if existing is None:
            raise FileNotFoundError
        order = (
            max(0, min(1000, int(sort_order)))
            if sort_order is not None
            else int(existing["sort_order"])
        )
        if processed is not None:
            avatar_blob, avatar_mime = processed
        elif remove_avatar:
            avatar_blob, avatar_mime = None, None
        else:
            avatar_blob, avatar_mime = existing["avatar_blob"], existing["avatar_mime"]
        connection.execute(
            """UPDATE docs_team
               SET name=?, role=?, email=?, bio=?, avatar_blob=?, avatar_mime=?,
                   sort_order=?, updated_at=?
               WHERE id = ?""",
            (
                clean_name, clean_role, clean_email, clean_bio,
                avatar_blob, avatar_mime, order, now, member_id,
            ),
        )
        _record_event(connection, "team_member_updated", "Team profile updated on /docs", now)
        row = connection.execute(
            """SELECT id, name, role, email, bio, sort_order, updated_at,
                      (avatar_blob IS NOT NULL AND length(avatar_blob) > 0) AS has_avatar
               FROM docs_team WHERE id = ?""",
            (member_id,),
        ).fetchone()
    return _row_to_team(row)


def delete_team_member(member_id: str) -> bool:
    if not re.fullmatch(r"[0-9a-f]{12}", member_id):
        return False
    now = time.time()
    with db.transaction() as connection:
        cursor = connection.execute("DELETE FROM docs_team WHERE id = ?", (member_id,))
        if cursor.rowcount == 0:
            return False
        _record_event(connection, "team_member_deleted", "Team profile removed from /docs", now)
    return True


def _probe_ollama_reachable() -> bool:
    """Best-effort loopback probe with short timeout and 10s cache."""
    base = settings.OLLAMA_BASE_URL.rstrip("/")
    now = time.monotonic()
    cached = _ollama_cache.get(base)
    if cached is not None and (now - cached[0]) < _OLLAMA_PROBE_TTL_SECONDS:
        return cached[1]
    reachable = False
    try:
        chat_url = term_helper._chat_url()
        parts = urlsplit(chat_url)
        probe_url = f"{parts.scheme}://{parts.netloc}/api/tags"
        with httpx.Client(trust_env=False, timeout=0.4) as client:
            response = client.get(probe_url)
            reachable = response.status_code < 500
    except (httpx.HTTPError, OSError, ValueError):
        reachable = False
    _ollama_cache[base] = (now, reachable)
    return reachable


def _dependency_names(dependant) -> set[str]:
    names: set[str] = set()
    if dependant is None:
        return names
    call = getattr(dependant, "call", None)
    if call is not None:
        names.add(getattr(call, "__name__", ""))
    for sub in getattr(dependant, "dependencies", ()) or ():
        names.update(_dependency_names(sub))
    return names


def _iter_api_routes(routes, prefix: str = "", inherited_deps: frozenset[str] = frozenset()):
    """Yield (full_path, APIRoute, dep_names) across flat and _IncludedRouter layouts."""
    for route in routes:
        if isinstance(route, APIRoute):
            if not getattr(route, "include_in_schema", True):
                continue
            deps = set(inherited_deps) | _dependency_names(route.dependant)
            yield prefix + route.path, route, deps
            continue
        original_router = getattr(route, "original_router", None)
        if original_router is not None:
            ctx = getattr(route, "include_context", None)
            sub_prefix = prefix + (getattr(ctx, "prefix", "") or "")
            ctx_deps = {
                getattr(dep.dependency, "__name__", "")
                for dep in (getattr(ctx, "dependencies", ()) or ())
                if getattr(dep, "dependency", None) is not None
            }
            yield from _iter_api_routes(
                original_router.routes,
                prefix=sub_prefix,
                inherited_deps=frozenset(set(inherited_deps) | ctx_deps),
            )


def _collect_api_catalog(app: FastAPI) -> list[dict[str, Any]]:
    catalog: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for full_path, route, deps in _iter_api_routes(app.routes):
        methods = sorted(m for m in (route.methods or ()) if m not in {"HEAD", "OPTIONS"})
        if not methods:
            continue
        if "require_admin" in deps:
            auth = "admin"
        elif "require_user" in deps:
            auth = "user"
        else:
            auth = "public"
        if route.summary:
            doc_first = route.summary
        elif route.endpoint and route.endpoint.__doc__:
            doc_first = route.endpoint.__doc__.strip().splitlines()[0]
        else:
            doc_first = route.name.replace("_", " ").capitalize()
        for method in methods:
            key = (method, full_path)
            if key in seen:
                continue
            seen.add(key)
            catalog.append({
                "method": method,
                "path": full_path,
                "summary": doc_first,
                "auth": auth,
            })
    catalog.sort(key=lambda item: (item["path"], item["method"]))
    return catalog


def _db_file_size() -> int:
    path = Path(settings.DATABASE_PATH)
    try:
        return path.stat().st_size if path.is_file() else 0
    except OSError:
        return 0


def collect_live_snapshot(app: FastAPI, started_at: float | None = None) -> dict[str, Any]:
    """Build sanitized live metrics, runtime flags, route catalog, and events."""
    ensure_seeded()
    with db.transaction() as connection:
        users_count = int(connection.execute("SELECT COUNT(*) FROM users").fetchone()[0])
        active_docs_count = int(
            connection.execute("SELECT COUNT(*) FROM documents WHERE status='active'").fetchone()[0]
        )
        total_pages = int(
            connection.execute(
                "SELECT COALESCE(SUM(page_count), 0) FROM documents WHERE status='active'"
            ).fetchone()[0]
        )
        memory_count = int(
            connection.execute("SELECT COUNT(*) FROM document_memory").fetchone()[0]
        )
        turns_count = int(
            connection.execute("SELECT COUNT(*) FROM tutor_turns").fetchone()[0]
        )
        term_hints_count = int(
            connection.execute("SELECT COUNT(*) FROM term_hints").fetchone()[0]
        )
        whiteboard_pages_count = int(
            connection.execute("SELECT COUNT(*) FROM whiteboard_pages").fetchone()[0]
        )
        team_count = int(
            connection.execute("SELECT COUNT(*) FROM docs_team").fetchone()[0]
        )

        # Privacy rule: never select email, filename, text, content, memory summary, or whiteboard notes/SVGs here.
        admin_events = connection.execute(
            "SELECT event_type, summary, created_at FROM docs_events ORDER BY created_at DESC LIMIT 12"
        ).fetchall()
        doc_events = connection.execute(
            "SELECT doc_type, page_count, created_at FROM documents "
            "WHERE status='active' ORDER BY created_at DESC LIMIT 8"
        ).fetchall()
        mem_events = connection.execute(
            "SELECT turn_count, updated_at FROM document_memory ORDER BY updated_at DESC LIMIT 8"
        ).fetchall()
        wb_events = connection.execute(
            "SELECT page_index, source_page, created_at FROM whiteboard_pages "
            "ORDER BY created_at DESC LIMIT 8"
        ).fetchall()

    events: list[dict[str, Any]] = []
    for row in admin_events:
        events.append({
            "type": row["event_type"],
            "summary": row["summary"],
            "created_at": format_iso_utc(datetime.fromtimestamp(row["created_at"], tz=timezone.utc)),
            "_ts": float(row["created_at"]),
        })
    for row in doc_events:
        kind = "PDF" if row["doc_type"] == "pdf" else "image"
        pages = int(row["page_count"])
        unit = "page" if pages == 1 else "pages"
        events.append({
            "type": "document_uploaded",
            "summary": f"Document uploaded ({kind}, {pages} {unit})",
            "created_at": format_iso_utc(datetime.fromtimestamp(row["created_at"], tz=timezone.utc)),
            "_ts": float(row["created_at"]),
        })
    for row in mem_events:
        turns = int(row["turn_count"])
        events.append({
            "type": "memory_updated",
            "summary": f"Rolling study memory updated ({turns} turns tracked)",
            "created_at": format_iso_utc(datetime.fromtimestamp(row["updated_at"], tz=timezone.utc)),
            "_ts": float(row["updated_at"]),
        })
    for row in wb_events:
        p_idx = int(row["page_index"])
        src_p = int(row["source_page"])
        events.append({
            "type": "whiteboard_created",
            "summary": f"Handwritten white page #{p_idx} generated (from PDF p.{src_p})",
            "created_at": format_iso_utc(datetime.fromtimestamp(row["created_at"], tz=timezone.utc)),
            "_ts": float(row["created_at"]),
        })
    events.sort(key=lambda item: item["_ts"], reverse=True)
    sanitized_events = [
        {"type": e["type"], "summary": e["summary"], "created_at": e["created_at"]}
        for e in events[:15]
    ]

    uptime = max(0, int(time.time() - started_at)) if started_at else 0
    return {
        "metrics": {
            "users_count": users_count,
            "active_documents_count": active_docs_count,
            "total_pages_indexed": total_pages,
            "memory_summaries_count": memory_count,
            "tutor_turns_count": turns_count,
            "term_hints_count": term_hints_count,
            "whiteboard_pages_count": whiteboard_pages_count,
            "team_count": team_count,
            "db_size_bytes": _db_file_size(),
        },
        "runtime": {
            "gemini_configured": bool(settings.GEMINI_API_KEY),
            "whiteboard_model": settings.WHITEBOARD_MODEL,
            "whiteboard_image_model_configured": bool(settings.WHITEBOARD_IMAGE_MODEL.strip()),
            "whiteboard_timeout_seconds": settings.WHITEBOARD_TIMEOUT_SECONDS,
            "local_evidence_enabled": settings.LOCAL_EVIDENCE_ENABLED,
            "local_term_helper_enabled": settings.LOCAL_TERM_HELPER_ENABLED,
            "local_memory_enabled": settings.LOCAL_MEMORY_ENABLED,
            "memory_update_every_turns": settings.MEMORY_UPDATE_EVERY_TURNS,
            "ollama_model": settings.OLLAMA_MODEL,
            "ollama_reachable": _probe_ollama_reachable(),
            "max_upload_mb": settings.MAX_UPLOAD_MB,
            "db_chunk_size_bytes": settings.DB_CHUNK_SIZE_BYTES,
            "uptime_seconds": uptime,
        },
        "apis": _collect_api_catalog(app),
        "events": sanitized_events,
    }
