# Notelyzer — Hackathon Demo Slice

A trimmed, working proof of the Notelyzer core loop (Architecture v2.4,
`../plan/AI_Study_Workspace_Project_Architecture.md`):

> upload a document → see its pages → ask questions with page-anchored context →
> receive streamed, grounded answers — with real token/cost data from `/api/usage`.

Backend: FastAPI + PyMuPDF + openai SDK → OpenRouter. Frontend: vanilla ES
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

# 2. Secrets — copy the example and paste YOUR OpenRouter key (never commit it)
Copy-Item .env.example .env
#   edit .env → set OPENROUTER_API_KEY (required for chat),
#   FAST_MODEL / FAST_MODEL_FALLBACK already carry the intended demo models.
#   .env is loaded automatically by config.py at import; shell-set variables win.

# 3. Start the backend — it also serves the frontend on the same origin
.\.venv\Scripts\python.exe -m uvicorn app:app --port 8000

# 4. Open the workspace
#   http://127.0.0.1:8000/
```

Upload a PDF or PNG/JPG/WebP (≤ 50 MB) → drag-select text → **Explain
selection** → the answer streams into the tutor panel with KaTeX math; page
`<` / `>` nav changes the ±1-page context window; `GET /api/usage` shows
accumulated tokens and estimated cost.

If `OPENROUTER_API_KEY` is empty, chat returns an SSE `error` event and the
Retry button appears — paste the key and retry.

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
| GET | `/api/usage` | `{requests, total_input_tokens, total_output_tokens, estimated_cost_usd}` |

### Voice (2026-11-20)

Mic button in the chat form: click to record, click again to stop → the
transcript is asked through the normal chat flow → the finished answer is
spoken aloud. Config: `STT_MODEL` (paid — needs the key's credit limit
raised above $0) and `TTS_MODEL` (free tier) in `.env`. Errors are
client-safe (no provider bodies; full detail in server logs).

**Gemini TTS (Google origin source):** set `TTS_PROVIDER=gemini` +
`GEMINI_API_KEY` (https://aistudio.google.com/apikey — billed by Google,
not OpenRouter) to speak via `gemini-3.8-flash-lite-tts` with its own key;
returns WAV, voice selectable via `GEMINI_TTS_VOICE` (30 prebuilt studio
voices; Bangla supported natively). STT is unaffected.

### Live Watcher (2026-11-20, Spec §4.2 demo slice)

Pen and highlighter over the page: pick a tool in the toolbar, draw — after
~1.5 s idle (1.0 s highlighter) an **Explain mark** pill appears over the
stroke cluster. Tap it → the composite crop (document + ink) plus the text
under the mark goes to the free vision model (`VISION_MODEL` in `.env`) →
the answer streams and is **spoken sentence-by-sentence while it streams**.
Voice questions automatically attach the recent mark or the current text
selection (§4.2.10). Undo/clear in the toolbar; ink resets on page change.

Free-tier rate limits apply to vision + TTS calls: 20 req/min, 50 req/day
(1,000/day once the account has held $10 in credits).

## Known demo deviations (expire after graduation)

| Area | Spec | Demo |
|---|---|---|
| Storage | SQLite + SQLAlchemy | In-memory dict + filesystem uploads |
| Sessions | Cookie/login sessions | One fixed demo session `demo` |
| Scanned pages | Lazy OCR (§8.3) | Marked "no extractable text", answered with hint |
| Voice | Backend STT/TTS, push-to-talk + hands-free toggle, voice commands (§5.5) | Demo-grade mic toggle → transcribe → auto-ask → spoken answer; STT `openai/gpt-transcribe` (paid), TTS owner-chosen free model; no PTT/toggle modes, no check-math command, no Safari MP4 remux |
| Watcher | Full §4.2: 4 canvases, eraser, zoom-aware pills, OCR, stroke persistence | Demo slice: one ink canvas (pen + translucent highlighter), undo/clear, cluster + idle pill, composite crop → free vision model, voice snapshots; no eraser/zoom/OCR/persistence |
| Math canvas / quiz / FTS5 search | Core features | Out of scope |
| History store | SQLite | In-memory, process lifetime |
| Backend layout | `app/` package (Spec §6) | Layered `controller/ service/ models/` (owner directive) |
| PDF.js standard fonts / cMaps | full dist | Not vendored — PDFs with non-embedded standard fonts render with system fallbacks; text layer unaffected |
| Zoom / pan / ink tools | Spec §4.1 | Not in demo — fit-width render + page nav only |
