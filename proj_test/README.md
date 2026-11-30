# Notelyzer

A student marks a step in a PDF or image, asks for an explanation, and tries a related exercise. The two-page public algebra lesson, citations, feedback, audit and classroom work with blank secrets.

## Start on this computer

Double-click `start.cmd` and open http://127.0.0.1:8765/demo-user. If the local server is already running, open that address directly. Keep the server window open during use.

## Fresh setup

Use Python 3.11+ and Node 22+ for tests. From the project root on Windows:

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r backend/requirements.txt
.\.venv\Scripts\python -m uvicorn app:app --app-dir backend --port 8000
```

On Unix use `.venv/bin/python`. The portable example listens on port 8000. Open the chosen port in your browser. Configure optional server settings in `backend/.env` using `backend/.env.example`. A process environment variable takes precedence. Google consent and a valid server-side `GEMINI_API_KEY` enable the requested `models/gemini-3.8-live` integration.

## Verify

```powershell
Push-Location backend
..\.venv\Scripts\python -m pytest tests
Pop-Location
npm install
$env:LIVE_TEST_BROWSER = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
node --test frontend/tests/*.test.cjs
```

The Chromium suite starts an isolated server on a free loopback port with temporary SQLite and upload directories. It substitutes token responses and a Live socket, and requests Chromium’s fake microphone. Without LIVE_TEST_BROWSER, Node runs only the pure logic tests. TEST_PYTHON can override the interpreter used by browser tests.

## Walkthrough

1. Open `/demo-user`, select the second equation and choose **Explain selection**. If Google sharing is off, choose **Use prepared sample** for the authored explanation, or allow Google sharing and select **Retry** to ask Gemini with the original selection.
2. Use the page citation, then choose **Try a similar problem**. Submit **34**, read the hint and submit **20**.
3. Open the result’s audit link and then Classroom. Repeat on page 2 to try addition.
4. For a private document, open Privacy & permissions, grant temporary storage and upload a file. For Live, enable Google separately. Typing and Explain do not request a microphone.

## Operation and limits

Routes include `/app`, `/audit`, `/admin`, `/demo-admin`, `/docs`, `/api/docs`, `/openapi.json`, `/architecture`, `/data`, `/security`, `/presentation`, `/pitchdeck` and `/prompt`. The original UTF-8 build brief is served byte-for-byte at `/prompt/download`.

SQLite and private uploads live under `backend/data/`. Set `NOTELYZER_DATA` to select a different private directory. The default upload cap is 50 MiB, configurable with `MAX_UPLOAD_MB`; images also have a 16-million-pixel cap. Idle data expires after an hour. A running server sweeps every minute and again at startup. The transcript lives in browser memory. Audit data belongs to a single tab and contains only public sample activity.

`render.yaml` supplies a single-instance Render launch configuration. A persistent disk mounted at the configured data directory is needed for retention across host replacement. The build was exercised locally. No public deployment, builder project or GitHub publication was performed. The prompt retains its original portal placeholders.

See `frontend/verification.txt` for observed results. PDF.js 4.10.38 and KaTeX 0.16.11 are bundled under `frontend/vendor/` with their licenses. The authored sample PDF, step bounds and regeneration script are under `backend/sample/`.

