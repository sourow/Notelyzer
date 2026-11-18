# Notelyzer Demo Slice — Implementation Plan

> **For agentic workers:** Use the `executing-plans` skill (or `subagent-driven-development`) to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Prove the core loop works in 3 days: upload a document → see its pages → ask questions with page-anchored context → receive streamed, grounded answers — producing the Proof artifact (screenshots + video + real token/cost data) for the Nov 20 submission.

**Architecture:** FastAPI backend + vanilla-JS frontend per Architecture v2.4 (`plan/AI_Study_Workspace_Project_Architecture.md`, the Spec). Deliberately trimmed: single anonymous session, in-memory history, no DB, no OCR, no voice, no ink/watcher. Deviations are listed below and expire when the demo graduates to the real build.

**Tech Stack:** Python 3.11+, FastAPI, uvicorn, PyMuPDF, Pillow, openai SDK → OpenRouter base URL, PDF.js (vendored), KaTeX (CDN), pytest + httpx for tests.

**Spec:** `plan/AI_Study_Workspace_Project_Architecture.md` (v2.4) — §3.1 model strategy, §5.1 upload flow, §6 module structure, §7 API design, §8 context management. Decisions D1–D3 in `plan/HACKATHON_PROGRESS.md`.

## Global Constraints (from Spec + SKILL.md — every task inherits these)

- Model IDs live in `.env`, never in code (Spec §3.1). Defaults: `FAST_MODEL=google/gemini-3-flash-preview`, `FAST_MODEL_FALLBACK=anthropic/claude-haiku-5.5`.
- Stream every answer; target < 2s to first token (Spec §1).
- Page context = current page ± 1 only (Spec §8.1). History window = last **6** turns (Decision D3).
- Detect file type from **first bytes**, never extension (Spec §5.1).
- Upload cap 50 MB; reject encrypted/broken PDFs with a clear message (Spec §8.4).
- Secrets only in `demo/backend/.env` (gitignored — root `.gitignore` already matches `.env` at any depth). Never paste keys into chat or code (SKILL.md §5.2).
- All files UTF-8, no BOM; verify encoding after every edit (SKILL.md §2.4).
- Tests are hermetic: LLM calls are always mocked in tests (SKILL.md §4).
- Frontend: vanilla ES modules, no build step (Spec §3).
- Commit after every task. Never push without owner approval (SKILL.md Rule 1).

## Deliberate Demo Deviations (expire after graduation)

| Area | Spec | Demo |
|---|---|---|
| Storage | SQLite + SQLAlchemy | In-memory dict + filesystem uploads |
| Sessions | Cookie/login sessions | One fixed demo session `demo` |
| Scanned pages | Lazy OCR (§8.3) | Marked "no extractable text", answered with hint |
| Voice / watcher / ink / math canvas / quiz / FTS5 search | Core features | Out of scope |
| History store | SQLite | In-memory, process lifetime |

## Timeline (3 days, Proof go/no-go)

- **Nov 17:** Tasks 1–3 (whole backend). In parallel: draft Story + Data Lifecycle form answers.
- **Nov 18:** Tasks 4–6 (frontend + live chat). **Go/no-go evening:** if Tasks 1–6 are green, continue; else switch Proof to scripted-concept-video fallback.
- **Nov 19:** Task 7 (E2E + demo script), record Proof video, screenshots.
- **Nov 20 morning:** submit — never at the deadline.

## Review Focus (failure modes the tests below pin)

1. **Page with no extractable text** (scanned PDF/image): a reasonable person still expects an answer — stream it with a visible "(no extractable text on this page…)" note instead of failing. Pinned: `test_ask_stream.py::test_no_text_page_streams_with_hint`.
2. **Encrypted or corrupt PDF:** expect a clear 400 rejection, not a stack trace. Pinned: `test_upload.py::test_encrypted_pdf_rejected`.
3. **Unsupported binary upload:** expect 415 with a human message listing accepted types. Pinned: `test_upload.py::test_unsupported_type_rejected`.
4. **Provider failure mid-stream:** expect the fallback model to complete the stream when the primary fails, and an SSE error event + working Retry when both fail. Pinned: `test_ask_stream.py::test_fallback_model_succeeds` and `test_ask_stream.py::test_provider_failure_emits_error_event` + manual frontend check (Task 6).
5. **Unicode filename / Banglish question text:** expect no mojibake end-to-end. Pinned: `test_upload.py::test_unicode_filename_ok`.

---

### Task 1: Backend skeleton, config, health endpoint

**Files:**
- Create: `demo/backend/requirements.txt`, `demo/backend/app/__init__.py`, `demo/backend/app/config.py`, `demo/backend/app/main.py`, `demo/backend/tests/test_health.py`, `demo/backend/.env.example`
- Test: `demo/backend/tests/test_health.py`

**Interfaces:**
- Produces: `config.Settings` (pydantic-settings or plain os.environ read) with fields `OPENROUTER_API_KEY: str`, `OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"`, `FAST_MODEL`, `FAST_MODEL_FALLBACK`, `HISTORY_TURNS = 6`, `MAX_UPLOAD_MB = 50`, `PRICE_IN_PER_M = 0.50`, `PRICE_OUT_PER_M = 3.00` (Spec §3.2 fast-tier prices; env-overridable). `app.main.app` with CORS open for dev and `GET /api/health -> {"status": "ok"}`.

- [x] **Step 1: Write the failing test** — `test_health.py`:

```python
from fastapi.testclient import TestClient
from app.main import app

def test_health_ok():
    client = TestClient(app)
    r = client.get("/api/health")
    assert r.status_code == 200 and r.json() == {"status": "ok"}
```

- [x] **Step 2: Run** `pytest tests/test_health.py -v` — expect FAIL (module missing).
- [x] **Step 3: Implement** `config.py` (Settings read from env; error at startup only if key missing when ask is called — demo tolerates missing key for health) and `main.py` (FastAPI app, `CORSMiddleware` allow-all for dev, include routers in later tasks, health route).
- [x] **Step 4:** `pip install -r requirements.txt` (fastapi, uvicorn, pymupdf, pillow, python-multipart, openai, pytest, httpx). Run test — expect PASS.
- [x] **Step 5:** Create `.env.example` with the keys above and empty values; create real `demo/backend/.env` locally (owner pastes the OpenRouter key into the file — never into chat, SKILL.md §5.2).
- [x] **Step 6: Commit** — `git add demo/backend && git commit -m "demo: backend skeleton with config and health endpoint"`

### Task 2: Upload, type detection, page extraction

**Files:**
- Create: `demo/backend/app/api/documents.py`, `demo/backend/app/services/document_service.py`, `demo/backend/tests/test_upload.py`
- Modify: `demo/backend/app/main.py` (include documents router)

**Interfaces:**
- Produces: `POST /api/documents/upload` (multipart `file`) → `200 {"document_id": str, "doc_type": "pdf"|"image", "page_count": int, "pages": [{"page": int, "text": str, "has_text": bool}]}`; errors: `415` unsupported, `400` encrypted/corrupt PDF, `413` over 50 MB. `GET /api/documents/{document_id}/file` → original/normalized file with correct `Content-Type`. `document_service.detect_type(head: bytes) -> str|None` (magic bytes: `%PDF`, JPEG `FF D8 FF`, PNG `89 50 4E 47`, WebP `RIFF…WEBP`), `document_service.extract_pdf_pages(path) -> (page_count, pages)` via PyMuPDF. Storage: `app/data/uploads/demo/{document_id}/source.<ext>` + `pages.json`.

- [x] **Step 1: Write the failing tests** — fixtures: generate a 2-page text PDF inline with `fitz` in a pytest fixture; an encrypted PDF via `doc.save(path, encryption=fitz.PDF_ENCRYPT_AES_256, owner_pw="x")`; a fake PNG (write magic bytes + junk). Tests: `test_upload_pdf_ok` (200, page_count==2, page 1 has text), `test_encrypted_pdf_rejected` (400), `test_unsupported_type_rejected` (415, message lists accepted types), `test_unicode_filename_ok` (Bangla-named file uploads, response JSON decodes cleanly), `test_file_served` (GET file → 200, content-type matches), `test_oversize_rejected` (413 over 50 MB).

- [x] **Step 2: Run** — expect FAIL.
- [x] **Step 3: Implement** `document_service` (detect → save → extract) and `documents.py` routes. Reject encrypted PDFs by checking `fitz.Document.needs_pass` (Spec §8.4). Overwrite rejection: none needed (random `document_id = uuid4().hex[:12]`).
- [x] **Step 4: Run** — expect PASS.
- [x] **Step 5: Commit** — `git commit -m "demo: upload with first-bytes detection and page text extraction"`

### Task 3: Context assembly, streaming ask, usage logger

**Files:**
- Create: `demo/backend/app/services/ai_service.py`, `demo/backend/app/services/context_service.py`, `demo/backend/app/api/tutor.py`, `demo/backend/app/data/usage.jsonl` (runtime-created), `demo/backend/tests/test_context.py`, `demo/backend/tests/test_ask_stream.py`, `demo/backend/tests/test_usage.py`
- Modify: `demo/backend/app/main.py` (include tutor router)

**Interfaces:**
- Produces:
  - `context_service.build_context(pages: list[dict], page: int, selection: str, question: str, history: list[dict]) -> list[dict]` — OpenAI-style messages: `[system] + history[-6:] + [user]`. Page window clamped to `[1, page_count]`. System prompt copy (fixed, Spec §5.4 style): `"You are Notlyzer, a study tutor embedded in a document workspace. Answer ONLY from the provided document context and the student's question. Ground every claim in the context; if the context does not contain the answer, say so briefly. Use LaTeX for math, wrapped in $...$ (inline) or $$...$$ (display). Be concise - the student reads while you stream. Reply in English."` User block format: `Document: {filename} - Page {p} of {n}` + `[Page {k}]` text blocks for the window + optional `[Selected passage]: {selection}` + `Question: {question}`. Page with no text emits `(no extractable text on this page - it may be scanned)`. Empty selection is omitted.
  - `ai_service.stream_completion(messages: list[dict], model: str) -> Iterator[dict]` — ONE model attempt: yields `{"type": "delta", "text": str}` chunks, final `{"type": "done", "usage": {"input": int|None, "output": int|None}}`; request params `extra_body={"usage": {"include": True}, "reasoning": {"effort": "low"}}` (Spec §3.1 — harmless for models without reasoning support). Raises on provider error.
  - `ai_service.stream_with_fallback(messages: list[dict]) -> Iterator[dict]` — tries `FAST_MODEL`, on provider error retries once with `FAST_MODEL_FALLBACK` (Spec §3.1), then raises; same event shapes. **tutor.py consumes this**, not `stream_completion`.
  - `POST /api/tutor/ask` — JSON `{"document_id": str, "page": int, "question": str, "selection": str = ""}` → `StreamingResponse` media_type `text/event-stream`; events: `data: {"type": "delta", "text": "..."}`\n\n … `data: {"type": "done", "usage": {...}}`\n\n; on provider failure after fallback: `data: {"type": "error", "message": "..."}`.
  - In-memory `HISTORY: dict[str, list[dict]]` per document (append turn after done; trim to `HISTORY_TURNS=6`, D3).
  - `usage_logger.append(usage: dict)` → jsonl row `{ts, model, input_tokens, output_tokens, cost_usd}` (cost = in/1M·`PRICE_IN_PER_M` + out/1M·`PRICE_OUT_PER_M`; `None` tokens → cost `None`). `GET /api/usage` → `{"requests": n, "total_input_tokens": int, "total_output_tokens": int, "estimated_cost_usd": float|None}`.

- [x] **Step 1: Write the failing tests.** `test_context.py`: window clamps at page 1 and page_count edges; selection included only when non-empty; no-text page emits the hint; history trimmed to 6. `test_ask_stream.py`: monkeypatch `ai_service.stream_with_fallback` with a fake yielding two deltas + done → response is SSE, body contains both `data: {"type": "delta"` lines in order and a final done; `test_no_text_page_streams_with_hint` (page text empty → stream still 200 and user message contains the hint); `test_fallback_model_succeeds` — monkeypatch `ai_service.stream_completion` with a fake that raises when `model == FAST_MODEL` and yields deltas when `model == FAST_MODEL_FALLBACK`, then call the real `stream_with_fallback` → stream completes (pins the retry that saves a live demo); `test_provider_failure_emits_error_event` (patch `ai_service.stream_with_fallback` to raise → SSE contains `{"type": "error"`). `test_usage.py`: two done events with usage → `/api/usage` sums correctly; `None` usage → cost `None`.
- [x] **Step 2: Run** — expect FAIL.
- [x] **Step 3: Implement** the three services + routes. `ai_service` builds one `openai.OpenAI(base_url=OPENROUTER_BASE_URL, api_key=...)` client lazily; retry lives in `stream_with_fallback` (primary → `FAST_MODEL_FALLBACK` → raise); `tutor.py` consumes `stream_with_fallback` only. (Load `pages.json` from `app/data/uploads/demo/{document_id}/` inside the ask route.)
- [x] **Step 4: Run** all three test files — expect PASS.
- [x] **Step 5: Commit** — `git commit -m "demo: page-anchored streaming ask with usage/cost logging"`

### Task 4: Frontend shell — upload + page rendering

**Files:**
- Create: `demo/frontend/index.html`, `demo/frontend/assets/css/style.css`, `demo/frontend/assets/js/app.js`, `demo/frontend/assets/js/api.js`, `demo/frontend/assets/js/document-viewer.js`
- Create: `demo/frontend/vendor/pdfjs/` — download PDF.js legacy build (`pdf.min.mjs`, `pdf.worker.min.mjs`, `pdf_viewer.css`) into it
- Modify: `demo/backend/app/main.py` — mount `demo/frontend` via `StaticFiles`, **after** the API routers so `/api/*` matches first (same origin — no CORS surface for the demo)

**Interfaces:**
- Consumes: Task 2 endpoints. Produces: `api.upload(file) -> upload response`, `api.fileUrl(document_id)`, `viewer.openDocument(uploadResponse)` — renders PDF via PDF.js (`getDocument(url)` + `page.render` at fit-width **plus the PDF.js text layer**: a `TextLayer` div positioned over the canvas, styled by the vendored `pdf_viewer.css`, so PDF text is mouse-selectable for Task 6; set `GlobalWorkerOptions.workerSrc` to the vendored worker path **before any render**), page nav `<`/`>` buttons calling `viewer.setPage(n)`; image docs drawn to a canvas with `drawImage` and no text layer; exposes `viewer.currentPage` and `viewer.pageContainerEl` (wrapper holding canvas + text layer).

- [x] **Step 1:** Download PDF.js dist files into `vendor/pdfjs/` (pin one version, e.g. pdfjs-dist 4.x legacy build).
- [x] **Step 2:** Implement layout per Spec §4 (toolbar top, viewport left, tutor panel right — static markup + CSS only, no chat logic yet), `api.js` fetch wrapper, `document-viewer.js` (workerSrc set before any render; canvas + text layer per page).
- [ ] **Step 3: Verify manually** — `uvicorn app.main:app --reload --app-dir demo/backend`, open `http://127.0.0.1:8000/` (StaticFiles serves the frontend, same origin): upload a PDF → page renders **and text is mouse-drag selectable** (text layer works); upload a PNG → drawn; page nav works; unsupported file → alert with server message.
- [x] **Step 4: Commit** — `git commit -m "demo: frontend shell with upload and PDF/image rendering"`

### Task 5: Chat panel — streaming answers + KaTeX + history

**Files:**
- Create: `demo/frontend/assets/js/tutor-chat.js`
- Modify: `demo/frontend/index.html`, `assets/css/style.css` (chat panel markup/styles), `app.js` (wire viewer page → chat context)

**Interfaces:**
- Consumes: Task 3 `POST /api/tutor/ask` SSE, Task 4 `viewer.currentPage`. Produces: `chat.ask(question, selection)` — POST, read the stream via `fetch` + `ReadableStream` reader, parse `data: {json}\n\n` frames, append delta text live into the current bubble — rendering **only** `delta.content` and ignoring any other delta fields (e.g. `reasoning_content`) so reasoning tokens never print; on `done` finalize; on `error` show retry button (Task 6 wires retry). KaTeX auto-render pass after finalize (delimiters `$$...$$`, `$...$`, ignore-in-option for `$` inside code). History display = whatever backend echoes next turn (client keeps last 6 turns in its own list for context display only).

- [ ] **Step 1:** Implement chat panel: message list, input box, send on Enter/button; question bubble includes `Page {n}` chip; selection chip when present.
- [ ] **Step 2:** Implement SSE reader + streaming render + KaTeX finalize.
- [ ] **Step 3: Verify manually with real key** — upload digital PDF, ask "what is this page about?" → streamed answer < 2s first token; follow-up "explain step 2" uses history; math page renders LaTeX; check `GET /api/usage` shows accumulated tokens/cost.
- [ ] **Step 4: Commit** — `git commit -m "demo: streaming chat with KaTeX and page-anchored context"`

### Task 6: Selection context + fallback UX

**Files:**
- Modify: `demo/frontend/assets/js/document-viewer.js` (expose `viewer.getSelection() -> str` from PDF.js text layer via `window.getSelection().toString()`), `tutor-chat.js` (Retry button re-sends stored last question), `index.html` (small "Explain selection" pill above selection)

**Interfaces:**
- Consumes: Task 3 `selection` field; Task 5 `chat.ask`. Produces: selecting text shows pill → click prefills and sends with selection; Retry re-sends the exact last `{question, selection, page}`.

- [ ] **Step 1:** Wire selection → pill → `chat.ask`. `mouseup`/`selectionchange` per Spec §5.2, pill hidden when selection empty.
- [ ] **Step 2:** Retry button: shown after `error` event, preserves last question (Spec §8.6).
- [ ] **Step 3: Verify manually** — select a paragraph → Explain → grounded answer; simulate provider failure (invalid model id in `.env`) → error event → swap to fallback model id → Retry works; image page (no text layer) → pill hidden, question still sends with hint context.
- [ ] **Step 4: Commit** — `git commit -m "demo: selection pill, fallback UX and retry"`

### Task 7: E2E smoke test, README, demo script

**Files:**
- Create: `demo/backend/tests/test_e2e.py`, `demo/README.md`, `demo/DEMO_SCRIPT.md`
- Modify: none

**Interfaces:**
- Consumes: everything above.

- [ ] **Step 1: E2E test** — TestClient: upload generated PDF → ask with mocked `stream_completion` → assert SSE contains delta + done, then a second ask asserting history context (fake asserts received messages include prior turn). Run — PASS.
- [ ] **Step 2: README** — run instructions (backend uvicorn + frontend static server), `.env.example` copy, known demo deviations table (copied from this plan).
- [ ] **Step 3: DEMO_SCRIPT** — the Proof recording plan (≤ 90 s, 1080p): ① upload digital PDF ② select a paragraph → Explain → streamed grounded answer with KaTeX ③ follow-up using history ④ page nav + second page question ⑤ show `/api/usage` cost counter (real token data = AI-Native Build evidence). Plus screenshots list: workspace, chat with LaTeX, usage endpoint.
- [ ] **Step 4: Full test suite** — `pytest demo/backend/tests -v` all PASS; manual live run once with real key end-to-end.
- [ ] **Step 5: Commit** — `git commit -m "demo: e2e smoke test, README and proof demo script"`

---

## Graduation note

If the demo is approved by the owner, `demo/backend/app/*` and `demo/frontend/assets/*` are promoted to the root `backend/` + `frontend/` layout from Spec §6 (SQLite, sessions, OCR, voice, watcher added there) — the demo is not throwaway code, it is the seed of the real build.
