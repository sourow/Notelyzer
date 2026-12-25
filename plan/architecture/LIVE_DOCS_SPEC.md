# Live `/docs` Module — Congress Spec & Notelyzer Implementation Plan

This document preserves the official Congress `/docs` module guidelines and system prompt verbatim, followed by the exact implementation plan for adding it to the Notelyzer codebase.

---

## Part 1 — Official Guidelines & System Prompt (Reference)

### Build a Live `/docs` Module (Recommended)

Optional but highly encouraged. A `/docs` page acts as your live pitch deck + technical whitepaper + system dashboard, giving investors and technical evaluators a fast, credible way to assess your product, team, and architecture in minutes.

### Why this matters

The `/docs` module is your single source of truth — a clear pitch deck for judges/investors/partners, a transparent technical document for engineers, and a live dashboard reflecting real data. It improves evaluation speed, fairness, trust, credibility, product readiness, and scalability.

### How to implement

1. Copy the `/docs` system prompt below.
2. Open your AI coding environment (Lovable / Cursor / Claude Code / Copilot).
3. Paste and run the prompt to generate the `/docs` route, pitch deck sections, technical docs, admin panel, visibility toggle + scheduling, and team section.
4. Connect `/docs` to live data (features, users, APIs, events).
5. Ensure admin panel can edit all sections, toggle ON/OFF, and set date/time availability.

### Verification checklist

- **Access:** OFF → not accessible · ON → public · date range → visible only in window.
- **Pitch deck:** all sections visible, editable, changes reflect immediately.
- **Team:** add members with image (auto-resized), name, role, email — consistent styling.
- **Tech docs:** architecture & data-flow diagrams load, APIs listed, stack clear.
- **Live data:** app changes reflect in `/docs` — no static content.
- **UX:** works on desktop & mobile, easy navigation, clean layout.

### Final check

Anyone opening `/docs` should understand the product in 2 minutes, evaluate the system in 10 minutes, trust the data, and see a polished product. Build it once. Use it everywhere.

### System Prompt

```text
SYSTEM PROMPT: Build a Live /docs Module (YC-Style Pitch Deck + Full Technical Documentation with Access Control)

ROLE:
You are a senior full-stack architect, product leader, and documentation systems designer.

OBJECTIVE:
Design and implement a /docs endpoint for the application (accessible via: {app_base_url}/docs) that serves as a live, comprehensive, and continuously updated documentation + pitch deck system.

This /docs page must combine:
1. A Y Combinator–style pitch deck (business-focused)
2. A deep technical documentation layer (engineering-focused)
3. A live data-driven system view (auto-synced with application state)

Additionally, include admin-controlled publishing, visibility scheduling, and team showcase capabilities.
```

---

## Part 2 — Current Gap in Notelyzer

| Requirement | Current State in Repo | Change Needed |
|---|---|---|
| Live `/docs` route | `backend/app.py` uses FastAPI default `docs_url="/docs"`, so `/docs` serves raw Swagger UI; `frontend/docs.html` is unreachable at `/docs` and lists outdated endpoints. | Move Swagger to `docs_url="/api/docs"`, `redoc_url=None`, and add a dedicated server-gated `GET /docs` route. |
| YC-style Pitch Deck | `frontend/pitchdeck.html` is a separate, static, hardcoded 5-slide HTML page. | Store editable YC-style sections in SQLite (`docs_sections`) and render them directly inside `/docs`. |
| Live Data Dashboard | Zero live database counts, live API introspection, feature flags, or event feed. | Add `GET /api/docs-hub/public` pulling real SQLite aggregates, FastAPI `app.routes`, runtime feature/AI flags, and sanitized recent events. |
| Technical Docs & Diagrams | Separate static pages without live API discovery or `/api/auth/*` + `/api/documents/{id}/memory`. | Render self-contained inline SVG Architecture & Data-Flow diagrams, live limits from `settings`, and an auto-discovered searchable API catalog inside `/docs`. |
| Admin Panel & Visibility Scheduling | Not implemented. | Add `docs_settings` (`is_enabled`, `visible_from`, `visible_until`), `require_admin`, and a slide-over Admin Panel inside `/docs`. |
| Team Showcase (Auto-Resized Photo) | Not implemented. | Add `docs_team` table, Pillow `256×256` centered square avatar resizing, and CRUD endpoints + Team grid UI. |

---

## Part 3 — Exact Implementation Plan (Where to Change)

### 1. Configuration (`backend/config.py`, `backend/.env.example`)

Add optional `/docs` admin & default-visibility environment variables:

```python
DOCS_ADMIN_EMAIL: str = _env("DOCS_ADMIN_EMAIL", "")
DOCS_ENABLED_DEFAULT: bool = _env("DOCS_ENABLED_DEFAULT", "1").lower() in {"1", "true"}
```

- **Admin rule:** If `DOCS_ADMIN_EMAIL` is set, only that casefolded account email is Admin. If left blank, the earliest registered user (`SELECT id FROM users ORDER BY created_at ASC LIMIT 1`) is automatically Admin so single-founder demos work with zero configuration while blocking any second user account from modifying `/docs`.
- **Visibility default:** `DOCS_ENABLED_DEFAULT=1` so `/docs` is immediately public for judges until toggled OFF or scheduled.

---

### 2. SQLite Schema (`backend/service/db.py`)

Add four additive tables to `_SCHEMA` and `_upgrade_auth_schema()` so existing SQLite databases upgrade cleanly in place without altering `users`, `sessions`, `documents`, or `document_memory`:

```sql
CREATE TABLE IF NOT EXISTS docs_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    is_enabled INTEGER NOT NULL DEFAULT 1,
    visible_from TEXT,
    visible_until TEXT,
    product_tagline TEXT NOT NULL DEFAULT '',
    updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS docs_sections (
    slug TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    subtitle TEXT NOT NULL DEFAULT '',
    body TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS docs_team (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL,
    email TEXT NOT NULL DEFAULT '',
    bio TEXT NOT NULL DEFAULT '',
    avatar_blob BLOB,
    avatar_mime TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at REAL NOT NULL,
    updated_at REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS docs_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,
    summary TEXT NOT NULL,
    created_at REAL NOT NULL
);
```

---

### 3. Backend Models, Service & Controller

#### New file: `backend/models/docs.py`
Pydantic schemas with strict validation:
- `DocsVisibilityUpdate(is_enabled: bool, visible_from: str | None, visible_until: str | None, product_tagline: str | None)` — validates ISO-8601 timestamps and ensures `visible_from < visible_until` when both are provided.
- `DocsSectionUpdate(title: str, subtitle: str = "", body: str, sort_order: int | None = None)`.
- `TeamMemberOut(id, name, role, email, bio, has_avatar, avatar_url, sort_order)`.

#### New file: `backend/service/docs_service.py`
- **`ensure_seeded()`**: Idempotently seeds `docs_settings` and 8 Notelyzer YC-style pitch deck sections (`hero`, `problem`, `solution`, `product`, `market`, `traction`, `business_model`, `roadmap`).
- **`is_admin_user(user)`**: Casefolded `DOCS_ADMIN_EMAIL` check with fallback to earliest registered user in `users`.
- **`evaluate_visibility(settings_row, now_utc)`**:
  - `is_enabled == 0` → `("disabled", False)`
  - `visible_from` set and `now < visible_from` → `("scheduled_upcoming", False)`
  - `visible_until` set and `now > visible_until` → `("scheduled_expired", False)`
  - `visible_from` or `visible_until` active → `("scheduled_active", True)`
  - Otherwise → `("public", True)`
- **`process_team_avatar(raw_bytes)`**:
  - Enforces `<= 5 MiB` upload size and `<= 16,000,000` pixel safety limit before decode.
  - Applies `PIL.ImageOps.exif_transpose` + `ImageOps.fit(img.convert("RGB"), (256, 256), method=Image.Resampling.LANCZOS)` and encodes as JPEG (`quality=85`, stripped EXIF) for uniform 1:1 team avatars.
- **`collect_live_snapshot(app, started_at)`**:
  - **Live SQLite metrics:** `users_count`, `active_documents_count`, `total_pages_indexed`, `memory_summaries_count`, `tutor_turns_count`, `term_hints_count`, `team_count`, `db_size_bytes`.
  - **Live runtime & AI config:** `gemini_configured` (boolean only — never leaks keys), `local_evidence_enabled`, `local_term_helper_enabled`, `local_memory_enabled`, `memory_update_every_turns`, `ollama_model`, `ollama_reachable` (fast loopback probe with 0.4 s timeout), `max_upload_mb`, `db_chunk_size_bytes`, `uptime_seconds`.
  - **Live API catalog:** Introspects `app.routes` directly (`APIRoute` methods, paths, summary/handler name, auth flag) so new routes appear automatically.
  - **Sanitized live activity feed:** Recent `docs_events` merged with non-sensitive metadata from `documents` (`Document uploaded (PDF, 12 pages)`) and `document_memory` (`5-chat memory summary updated`). **Privacy rule:** never exposes user emails, document filenames, extracted text, chat transcripts, memory content, or API keys.

#### New file: `backend/controller/docs_controller.py`
Public/visibility-gated routes (mounted without global `require_user`):
- `GET /docs` — Serves `frontend/docs.html` when publicly visible or when requested by a signed-in Admin; returns `404` HTML ("Documentation is currently unavailable") to non-admins when OFF or outside the scheduled window (`Cache-Control: no-store`).
- `GET /api/docs-hub/public` — Returns `{visibility, is_admin, sections, team, live}` (`404` for non-admins when unavailable; full payload + preview status for Admin).
- `GET /api/docs-hub/team/{member_id}/avatar` — Streams resized 256×256 JPEG avatar (respecting visibility rules).

Admin-only routes (guarded by `require_admin`: `401` signed out, `403` non-admin):
- `PUT /api/docs-hub/settings` — Toggle ON/OFF, set/clear `visible_from` & `visible_until`, update tagline.
- `PUT /api/docs-hub/sections/{slug}` — Edit/create any pitch deck section with immediate SQLite persistence.
- `POST /api/docs-hub/sections/reset` — Reset pitch sections to default Notelyzer copy.
- `POST /api/docs-hub/team` — Add team member (multipart form with optional auto-resized `avatar` upload).
- `PUT /api/docs-hub/team/{member_id}` — Edit team member / replace or remove avatar.
- `DELETE /api/docs-hub/team/{member_id}` — Delete team member.

#### Modified file: `backend/app.py`
- Update FastAPI instantiation to `FastAPI(title="Notelyzer", lifespan=lifespan, docs_url="/api/docs", redoc_url=None)` so Swagger stays accessible at `/api/docs` without hijacking `/docs`.
- Record `app.state.started_at = time.time()` in `lifespan`.
- Register `docs_router` before `app.mount("/", StaticFiles(...))`.

---

### 4. Frontend Live `/docs` Hub & Admin Panel

#### Modified file: `frontend/docs.html`
Replace the outdated static HTML with the live, responsive `/docs` hub matching Notelyzer’s editorial design tokens (`assets/css/style.css` + `assets/css/docs.css`):
- **Sticky Navigation:** Brand, section jumps (`Pitch Deck`, `Live Dashboard`, `Technical Docs`, `Team`), `Workspace` (`/`), `Swagger API` (`/api/docs`), and `Admin Panel` toggle (Admin-only, with `Sign in` link when signed out).
- **Admin Preview Banner:** Shown only to Admin when `/docs` is OFF or scheduled, clearly displaying the current public availability window.
- **YC-Style Pitch Deck:** All 8 DB-backed sections (`hero` through `roadmap`) with reading view and slide-focus mode; Admin edits reflect immediately.
- **Live System Dashboard:** Auto-synced KPI cards, AI/Feature status badges, and recent sanitized event feed with manual **Refresh** + 30 s auto-refresh.
- **Technical Documentation:** Self-contained inline SVG **System Architecture Diagram** and **Data-Flow Diagram** (zero external CDN dependencies), live-configured Limits table, Tech Stack summary, and searchable live API table populated from `app.routes`.
- **Team Showcase:** Responsive grid with consistent 256×256 circular/rounded avatars (or monogram fallback), name, role, bio, and email link.
- **Slide-Over Admin Panel:** Tabs for **Visibility & Scheduling** (ON/OFF toggle + `datetime-local` start/end window), **Pitch Deck Editor** (live edit + reset), and **Team Manager** (add/edit/delete + photo upload with preview).

#### New files: `frontend/assets/css/docs.css` & `frontend/assets/js/docs.js`
Dedicated styling and vanilla ES module isolated from `index.html`’s `auth-bootstrap.js` module graph so existing workspace tests (`module-version.test.cjs`, `test_frontend.py`) remain unaffected.

#### Modified file: `frontend/index.html`
Add a clean `Docs` link (`<a href="/docs" class="btn btn-sm">Docs</a>`) in the workspace topbar for one-click navigation during demos.

---

### 5. Verification Plan

#### New automated test file: `backend/tests/test_docs_hub.py`
1. **Route separation:** `GET /api/docs` serves Swagger UI (`200`); `GET /docs` serves the Live Docs Hub (`200`), not Swagger.
2. **Access control & scheduling:**
   - Default ON → signed-out visitor receives `200`.
   - Toggled OFF → signed-out & non-admin receive `404`; Admin still receives `200` with `visibility.status == "disabled"`.
   - Future / active / expired `visible_from`–`visible_until` windows enforce public access strictly inside the window.
3. **Admin authorization:** Signed-out gets `401`; non-admin second account gets `403`; Admin succeeds on settings, sections, and team mutations.
4. **Immediate pitch deck reflection:** `PUT /api/docs-hub/sections/problem` persists and immediately updates `GET /api/docs-hub/public`.
5. **Team photo auto-resize:** Uploading a non-square image (`600×300`) via `POST /api/docs-hub/team` stores and returns a `256×256` JPEG at `/api/docs-hub/team/{id}/avatar`.
6. **Live telemetry & privacy:** New users, uploaded PDFs, and saved memory summaries increment `live.metrics` immediately; `live.apis` lists real app routes; private filenames and user emails never appear in `/api/docs-hub/public`.

#### Commands
```powershell
.\backend\.venv\Scripts\python.exe -m pytest -q backend/tests tests
node --test frontend/tests/*.test.cjs
```
