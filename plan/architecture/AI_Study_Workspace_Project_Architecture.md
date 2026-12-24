# Notelyzer architecture

[Run locally](../../README.md) · [Document watcher](DOCUMENT_WATCHER_SPEC.md) · [Hybrid tutor](HYBRID_TUTOR.md) · [Local LLM training and memory](LOCAL_LLM_TRAINING_AND_MEMORY_GUIDE.md)

One [FastAPI process](../../backend/app.py) serves the browser workspace and its API. The server owns accounts, document storage, per-document memory summaries and access to provider credentials. The browser owns the active page, ink, microphone, transcript and Gemini Live connection.

```mermaid
flowchart LR
    Browser[Reader and tutor] -->|Session, upload, restore| API[FastAPI]
    API <--> DB[(SQLite)]
    Browser -->|Request Live token| API
    API -->|Mint one-use credential| Google[Gemini Live]
    Browser <-->|Page context, questions, audio and transcript| Google
    Browser -->|Optional passage lookup| API
    Browser -->|Optional term hint & memory summary| API
    API -->|Term extraction & summary generation| Ollama[Loopback Ollama]
```

## Account and document lifecycle

1. The [browser bootstrap](../../frontend/assets/js/auth-bootstrap.js) checks `GET /api/auth/me`. A signed-out visitor goes to the login page. Registration and login issue an opaque seven-day session cookie. It is HttpOnly, SameSite=Lax and Secure over HTTPS. Logout revokes the session. [Authentication routes](../../backend/controller/auth_controller.py) · [Password and session handling](../../backend/service/auth_service.py)
2. The [upload route](../../backend/controller/documents_controller.py) limits the file size and checks its signature. [PyMuPDF extracts PDF text](../../backend/service/document_service.py) page by page. Pillow verifies images, which enter the reader as one page without a text layer. The reader can send pixels from scans to Gemini. Local passage search requires extracted text.
3. The [repository](../../backend/service/document_repository.py) saves the owner, metadata, SHA-256 digest, numbered pages and original bytes in one transaction. The default chunk size is 1 MiB. The response contains the page text and document ID. The viewer fetches the original bytes separately.
4. `GET /api/documents/current` returns the account's latest active persistent upload, or 204. The [workspace](../../frontend/assets/js/app.js) discards stale restoration responses if another upload or close action intervenes. Opening a document resets the chat and starts at page 1. Page number, ink, zoom and the Live socket are transient; per-document conversation memory persists in SQLite when enabled.
5. Closing a document or signing out leaves uploads in storage. A new upload becomes current and older uploads remain stored. `DELETE /api/documents/{id}` removes an owned document, its pages, chunks, tutor turns, term hints and conversation memory (`document_memory`). The database cascades those deletions. HTTP usage totals remain separate. Removing the latest document can make an older upload current again.

The [SQLite layer](../../backend/service/db.py) uses WAL, foreign keys and a transaction per operation. New account uploads persist across restarts. The startup and once-per-minute cleanup applies only to expiring records. Keep the database directory on persistent storage if the server is redeployed. The default file is `backend/data/notelyzer.db`.

### Existing installations

The ownership schema upgrade assigns active unowned documents and unowned usage to the sole account only when exactly one account exists at upgrade time. File downloads check ownership before consulting any legacy source file. Unknown and foreign documents return 404. [Ownership tests](../../backend/tests/test_document_ownership.py)

An [explicit import script](../../backend/scripts/migrate_uploads_to_sqlite.py) supports older uploads with `pages.json` and source files. To inspect a legacy installation from the repository root, run the following command.

```text
python backend/scripts/migrate_uploads_to_sqlite.py --dry-run --root backend/data/uploads/demo --usage-file backend/data/usage.jsonl
```

The dry run counts readable metadata and usage rows. Verify that the original files are present and belong to the intended account before importing. A write requires an existing account supplied through `--owner-email` in place of `--dry-run`. The importer records completed migrations and leaves source files in place. A fresh install needs no import.

## Tutoring interfaces

| Interface | Behavior |
| --- | --- |
| `POST /api/voice/live-token` | FastAPI requests a single-use Google credential. The browser opens its own Live socket for typed questions, Explain actions and calls. |
| `POST /api/documents/{id}/supporting-passage` | Optional same-origin lexical search in Python over extracted text in SQLite for the authenticated account's open document. |
| `POST /api/tutor/term-hint` | Optional same-origin call to loopback Ollama (`study-evidence:latest`, fine-tuned from `LiquidAI/LFM2.5-1.2B-Instruct`) after a completed answer to extract a 1–5 word verbatim concept hint. |
| `GET` / `POST` / `DELETE /api/documents/{id}/memory` | Optional same-origin endpoints (`LOCAL_MEMORY_ENABLED`) using loopback Ollama to read, asynchronously update and clear the rolling per-document conversation summary stored in SQLite `document_memory`. |
| `POST /api/tutor/ask` and `/api/tutor/ask-crop` | Separate HTTP clients can stream answers via server-sent events through the configured OpenRouter-compatible provider. Completed exchanges and usage are stored in SQLite. |
| `POST /api/voice/transcribe` and `/api/voice/speak` | Separate HTTP speech routes use OpenRouter for transcription and OpenRouter or Gemini for synthesis. |
| `GET /api/usage` | The account's recorded HTTP tutor requests, token totals and estimated cost. Direct Live traffic bypasses this ledger. |

The [HTTP tutor](../../backend/controller/tutor_controller.py) uses recent document history plus neighboring pages. On a provider API error, the [text stream](../../backend/service/ai_service.py) can try a fallback model before output begins. The crop route uses the configured vision model or text under the mark. The interactive browser routes both typing and voice through [Gemini Live](../../frontend/assets/js/live-session.js).

## Local-LLM conversation memory

Notelyzer carries study continuity across page reloads and Gemini Live reconnects via an opt-in local-LLM summarization layer (`LOCAL_MEMORY_ENABLED=0` by default; see [the local LLM training and memory guide](LOCAL_LLM_TRAINING_AND_MEMORY_GUIDE.md)):

- **Model runtime**: Runs on loopback Ollama using either a multi-task fine-tuned `LiquidAI/LFM2.5-1.2B-Instruct` LoRA (`r=16, alpha=32`, `MAX_LENGTH=1536`, preserving the `21/26` term-extraction benchmark) or a dedicated summary model (`OLLAMA_SUMMARY_MODEL`).
- **SQLite persistence (`document_memory`)**: Stores one rolling summary per owned document (`document_id PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE`, `summary`, `turn_count`, `updated_at`), exposed through owner-scoped, same-origin `GET`, `POST` (`{turns:[{role,page,text}]}` → `{summary,turn_count,updated_at}`) and `DELETE /api/documents/{id}/memory`.
- **Live capture & reconnect injection**: Completed uninterrupted exchanges (using both `inputAudioTranscription: {}` and `outputAudioTranscription: {}` for spoken turns) are batched in `memory-client.js` and asynchronously update `document_memory` after every 5 completed chats (`MEMORY_UPDATE_EVERY_TURNS=5`) plus a flush on call end or document close without blocking chat or audio, aborting in-flight requests on document switch or close and preserving prior memory on timeout, busy worker, invalid output or `NO_UPDATE`. On a new Live session, the browser injects the saved summary as unverified prior notes inside the initial silent workspace context while keeping the current page authoritative.
- **Exact summary-generation system prompt (shared by trainer, evaluator and runtime)**:

> You update concise study-session memory for a student reading a document with a tutor. Read the document title, optional prior memory, and recent Q&A turns. Output ONLY the four lines `Topics:`, `Struggles:`, `Resolved:`, and `Next:` (under 800 characters total). Keep only facts stated in the prior memory or turns—never invent page numbers, quotes, or formulas. Move resolved confusions from Struggles to Resolved. If the new turns contain no study content, output `NO_UPDATE`.

## Roadmap

The current workspace opens the most recent document. A document library, saved ink and restoration of the last reading position remain future work. The [handwriting proposal](https://github.com/sourow/Notelyzer/blob/309acd901d4ac13d9e9bf3fef70f3cb73766cd10/plan/HANDWRITING_INLINE_SOLUTIONS.md) describes an opt-in preview for worked solutions that students could accept, correct or dismiss. It would require handwriting recognition, a separate annotation layer and persistence across page changes.
