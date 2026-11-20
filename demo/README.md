# Notelyzer — Hackathon Demo Slice

A trimmed, working proof of the Notelyzer core loop (Architecture v2.4,
`../plan/AI_Study_Workspace_Project_Architecture.md`):

> upload a document → see its pages → ask questions with page-anchored context →
> hear Gemini answer while you continue reading and marking the page.

Backend: FastAPI + PyMuPDF + Gemini Live token issuance. Frontend: vanilla ES
modules, PDF.js (vendored), KaTeX (CDN) — no build step.

## Layout note (deviation from Spec §6 / plan paths)

Per owner directive (`2219a4a`), the backend uses a **layered layout** instead
of the plan's `app/`-package layout:

| Plan path | Actual path |
|---|---|
| `demo/backend/app/main.py` | `demo/backend/app.py` |
| `demo/backend/app/config.py` | `demo/backend/config.py` |
| `demo/backend/app/api/documents.py` | `demo/backend/controller/documents_controller.py` |
| `demo/backend/app/api/tutor.py` | `demo/backend/controller/tutor_controller.py` |
| `demo/backend/app/services/X.py` | `demo/backend/service/X.py` |
| `demo/backend/app/data/uploads/…` | `demo/backend/data/uploads/…` |

Models live in `demo/backend/models/`. Everything else matches the plan.

## Run it

```powershell
# 1. Environment (once) — Python 3.11+ (demo developed on 3.14)
cd demo/backend
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt

# 2. Set GEMINI_API_KEY in .env using a Google project with gemini-3.8-live access.
if (!(Test-Path .env)) { Copy-Item .env.example .env }
#   .env is loaded automatically by config.py at import; shell-set variables win.

# 3. Start the backend — it also serves the frontend on the same origin
.\.venv\Scripts\python.exe -m uvicorn app:app --port 8000

# 4. Open the workspace
#   http://127.0.0.1:8000/
```

Upload a PDF or PNG/JPG/WebP (≤ 50 MB), click **Start call**, and allow
microphone access. Select a passage or draw a mark, then ask what it means.
Gemini speaks and the tutor panel displays the answer. **End call** releases
the microphone. Typed questions can start a session with the microphone off.
Use localhost or HTTPS for browser microphone and AudioWorklet support.

### Frontend-only static server (optional)

The frontend is served by the backend at `/` (mounted after the API routers).
For pure-frontend iteration you can serve `demo/frontend` with any static
server on another port — CORS is open in dev — but same-origin is the demo path.

## Tests

```powershell
cd demo/backend
.\.venv\Scripts\python.exe -m pytest tests -v
```

All LLM calls are mocked in tests (hermetic; SKILL.md §4). Suite covers:
upload type detection (first bytes), encrypted/corrupt PDF rejection, unicode
filenames, oversize cap, SSE delta/done/error shapes, model fallback retry,
±1-page context window, history trim to 6 turns, usage/cost aggregation, and
an E2E upload → ask → history smoke (`tests/test_e2e.py`).

## API quick reference

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | liveness |
| POST | `/api/documents/upload` | multipart `file` → `{document_id, doc_type, page_count, pages[]}` |
| GET | `/api/documents/{id}/file` | original/normalized file |
| POST | `/api/tutor/ask` | SSE stream: `delta` … `done` / `error` |
| POST | `/api/tutor/ask-crop` | multipart crop + metadata (pen mark) → same SSE stream via the vision model |
| POST | `/api/voice/transcribe` | multipart audio (webm/m4a/wav/…) → `{"text"}` |
| POST | `/api/voice/speak` | `{"text"}` → mp3 audio bytes |
| POST | `/api/voice/live-token` | one-use Gemini Live credential for the browser demo |
| GET | `/api/usage` | `{requests, total_input_tokens, total_output_tokens, estimated_cost_usd}` |

### Live session

The browser connects directly to Gemini with a short-lived token. It sends
the rendered page, nearby extracted text, changed selections, and finished
pen/highlighter marks as context. A spoken or typed question, including an
Explain pill click, requests an answer. Gemini detects pauses and interruptions.
Changing pages updates context in the same call. Opening another document ends it.
The legacy tutor and voice HTTP routes remain available to API callers.
`/api/usage` reports the legacy tutor requests only.

## Known demo deviations (expire after graduation)

| Area | Spec | Demo |
|---|---|---|
| Storage | SQLite + SQLAlchemy | In-memory dict + filesystem uploads |
| Sessions | Cookie/login sessions | One fixed demo session `demo` |
| Scanned pages | Lazy OCR (§8.3) | Rendered page image shared with Gemini |
| Voice | Backend STT/TTS and voice commands (§5.5) | One Gemini Live session with automatic turn detection and interruption |
| Watcher | Full §4.2 | One ink canvas, undo/clear, clustered marks, selection sharing and optional Explain pills |
| Math canvas / quiz / FTS5 search | Core features | Out of scope |
| History store | SQLite | In-memory, process lifetime |
| Backend layout | `app/` package (Spec §6) | Layered `controller/ service/ models/` (owner directive) |
| PDF.js standard fonts / cMaps | full dist | Not vendored — PDFs with non-embedded standard fonts render with system fallbacks; text layer unaffected |
| Zoom / pan / ink tools | Spec §4.1 | Not in demo — fit-width render + page nav only |
