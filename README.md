# Notelyzer

Open a PDF or a photo of your notes, circle a confusing step, and ask the tutor to explain it. Notelyzer gives Gemini Live the visible page, nearby text and the exact selection or mark. You can type with the microphone off or speak and follow the transcript.

[How it works](plan/architecture/AI_Study_Workspace_Project_Architecture.md) · [Document watcher](plan/architecture/DOCUMENT_WATCHER_SPEC.md) · [Local evidence](plan/architecture/HYBRID_TUTOR.md) · [Local LLM training and memory](plan/architecture/LOCAL_LLM_TRAINING_AND_MEMORY_GUIDE.md) · [Master prompt](plan/prompt/MASTER_PROMPT.md)

## Run locally

Use Python 3.11 or newer. Run these commands from the repository root. FastAPI serves the JavaScript modules and bundled PDF.js files directly.

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install -r backend/requirements.txt
python -m uvicorn app:app --app-dir backend --host 127.0.0.1 --port 8000
```

On macOS or Linux, activate with `source .venv/bin/activate`. Open [the workspace](http://127.0.0.1:8000/) and register a local account. [Health](http://127.0.0.1:8000/api/health) and [interactive API docs](http://127.0.0.1:8000/docs) are served by the same process.

### Try the reader without a provider key

1. Upload a PDF, JPEG, PNG or WebP file up to 50 MiB. Select text on a digital PDF, or draw on any page with the pen or highlighter.
2. Zoom in with a pinch or Ctrl/⌘ + wheel. Undo removes one stroke. Changing pages clears the ink.
3. Refresh or log out and back in. The latest upload for that account reopens on page 1. **Close document** clears the workspace and ends the call. The document stays in SQLite.

### Enable the tutor

Copy [backend/.env.example](backend/.env.example) to `backend/.env` if you do not already have one. Set `GEMINI_API_KEY` to a server key with access to `models/gemini-3.8-live` and restart FastAPI. Process environment variables take precedence.

Select text and click **Explain selection**, circle a step and click **Explain mark**, or type a question. **Start call** requests microphone access on localhost or HTTPS. Both typed and spoken tutoring use Gemini Live. While connected, the browser sends page images, nearby text, selections, marks and questions to Google, plus audio when the microphone is on. Use material you can share. Math rendering loads KaTeX from jsDelivr.

For source questions such as “Where did we learn that?”, set `LOCAL_EVIDENCE_ENABLED=1`. The server searches the open document and can send up to two exact excerpts back to Gemini. Optionally set `LOCAL_TERM_HELPER_ENABLED=1` with an Ollama model running on loopback. [Setup and limitations](plan/architecture/HYBRID_TUTOR.md)

## Verify the implementation

With the Python environment active, run the following from the repository root. The frontend suite uses Node.js 22 or newer and its built-in test runner.

```powershell
python -m pytest -q backend/tests tests training/test_term_helper.py
python training/corpus.py
$testFiles = (Get-ChildItem frontend/tests -Filter '*.test.cjs').FullName
node --test @testFiles
```

On shells that expand wildcards, use `node --test frontend/tests/*.test.cjs`. The default suites use temporary databases and simulated providers. To run the three browser scenarios, set `LIVE_TEST_BROWSER` to a Chrome or Edge executable.

```powershell
$env:LIVE_TEST_BROWSER = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
python -m pytest -q backend/tests/test_live_browser.py
```

The [browser tests](backend/tests/test_live_browser.py) exercise the watcher, hybrid evidence and account restoration with a fake microphone and simulated Gemini traffic. The [opt-in provider test](tests/test_gemini_live_smoke.py) checks real token issuance when both `RUN_LIVE_PROVIDER_TESTS=1` and a key are supplied in the environment. It does not measure answer quality.

## Implementation and evidence

| Where to start | What to inspect |
| --- | --- |
| [Backend](backend/app.py) | FastAPI routes, account sessions and SQLite persistence |
| [Browser](frontend/assets/js/auth-bootstrap.js) | Login, document restoration and workspace initialization |
| [Live session](frontend/assets/js/voice-controls.js) | Page context, questions, microphone and playback |
| [Training](training/PLAN.md) | Three LoRA training rounds, datasets, notebooks and comparative predictions |

The local term helper scored **21/26** on held-out simulated English replies, including 9/14 named terms and 12/12 abstentions. This benchmark measures term extraction. See the [matched base](training/runs/matched-base-test.jsonl) and [tuned predictions](training/runs/round3-e3-test.jsonl).

### Code navigation with Graphify

We used Graphify to trace how the workspace reopens a saved document. The [generated report](graphify-out/GRAPH_REPORT.md) and [queryable graph](graphify-out/graph.json) cover the backend and frontend code, including their tests and excluding vendored PDF.js. Graphify 0.9.111 refreshed the local code graph with `graphify update .`.

To reproduce the lookup, run this command from the repository root with Graphify installed.

```sh
graphify path backend_controller_documents_controller_current_document backend_service_db_transaction
```

Graphify found two calls. The [current document route](backend/controller/documents_controller.py#L81) passes the authenticated account ID to the [repository](backend/service/document_repository.py#L94), which opens a [SQLite transaction](backend/service/db.py#L153) to read the latest persistent upload.

### Project history

The [phased build prompt](plan/prompt/MASTER_PROMPT.md) records the competition brief. Its [contract tests](tests/test_master_prompt.py) check the prompt text. The [current architecture](plan/architecture/AI_Study_Workspace_Project_Architecture.md) describes the implemented account and storage behavior.

Earlier milestones remain available in Git at the [frozen demo](https://github.com/sourow/Notelyzer/tree/5befdb845a9bce49b86ef7d5125b5263a12c989c/demo), [planning and submission records](https://github.com/sourow/Notelyzer/tree/309acd901d4ac13d9e9bf3fef70f3cb73766cd10/plan) and [design notes](https://github.com/sourow/Notelyzer/tree/309acd901d4ac13d9e9bf3fef70f3cb73766cd10/docs/superpowers).
