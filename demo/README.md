# Notelyzer — Hackathon Demo Slice

Open a PDF or photo of your notes, select a passage or circle an equation, and ask the tutor about it while you read. Gemini speaks and the tutor panel displays its reply. [Demo features and remaining work](DEMO_PLAN.md)

FastAPI serves the API and frontend from [backend/app.py](backend/app.py). The backend uses PyMuPDF for text extraction and keeps its routes, services, and request models under `backend/controller/`, `backend/service/`, and `backend/models/`. The frontend uses vanilla JavaScript modules, vendored PDF.js, and KaTeX from a CDN.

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

On a phone or tablet, pinch to zoom and collapse the conversation for more reading space. On desktop, use Ctrl/⌘ + wheel to zoom. **Undo** removes the last stroke. Turning the page clears its ink. **Close document** ends the session and returns to the upload screen.

## Tests

Run both suites from the repository root in PowerShell.

```powershell
.\demo\backend\.venv\Scripts\python.exe -m pytest demo/backend/tests -q
$testFiles = (Get-ChildItem demo/frontend/tests -Filter '*.test.cjs').FullName
node --test @testFiles
```

The Python suite exercises uploads, HTTP tutoring, token issuance, and speech endpoints with simulated providers. Set `LIVE_TEST_BROWSER` to a local Chrome or Edge executable to include the optional browser scenario. The Node suite covers viewer gestures, ink input, connection status, and upload startup. [Verified results and known browser fixture issue](DEMO_PLAN.md#delivery-and-remaining-checks)

## API quick reference

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/health` | liveness |
| POST | `/api/documents/upload` | multipart `file` → `{document_id, filename, doc_type, page_count, pages[]}` |
| GET | `/api/documents/{id}/file` | original uploaded file |
| POST | `/api/tutor/ask` | HTTP tutor answer via server-sent events (`delta`, `done`, or `error`) |
| POST | `/api/tutor/ask-crop` | HTTP tutor answer for a multipart crop, using vision when configured or supplied text under the mark otherwise |
| POST | `/api/voice/transcribe` | multipart audio (webm/m4a/wav/…) → `{"text"}` |
| POST | `/api/voice/speak` | text to MP3 (OpenRouter) or WAV (Gemini TTS) |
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

Scanned pages supply visual context through the rendered page or a marked crop. PDF text selection requires an embedded text layer. The bundled PDF.js distribution includes the renderer, worker, and text-layer CSS. PDFs that rely on external standard fonts or character maps may render differently. [Planned reader and storage features](DEMO_PLAN.md#planned-beyond-the-demo)
