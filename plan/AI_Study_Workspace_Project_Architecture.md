# Notelyzer architecture

[Run locally](../README.md) · [Document watcher](DOCUMENT_WATCHER_SPEC.md) · [Hybrid tutor](HYBRID_TUTOR.md)

One [FastAPI process](../backend/app.py) serves the browser workspace and its API. The server owns accounts, document storage and access to provider credentials. The browser owns the active page, ink, microphone, transcript and Gemini Live connection.

```mermaid
flowchart LR
    Browser[Reader and tutor] -->|Session, upload, restore| API[FastAPI]
    API <--> DB[(SQLite)]
    Browser -->|Request Live token| API
    API -->|Mint one-use credential| Google[Gemini Live]
    Browser <-->|Page context, questions, audio and transcript| Google
    Browser -->|Optional passage lookup| API
    API -->|Optional term extraction| Ollama[Loopback Ollama]
```

## Account and document lifecycle

1. The [browser bootstrap](../frontend/assets/js/auth-bootstrap.js) checks `GET /api/auth/me`. A signed-out visitor goes to the login page. Registration and login issue an opaque seven-day session cookie. It is HttpOnly, SameSite=Lax and Secure over HTTPS. Logout revokes the session. [Authentication routes](../backend/controller/auth_controller.py) · [Password and session handling](../backend/service/auth_service.py)
2. The [upload route](../backend/controller/documents_controller.py) limits the file size and checks its signature. [PyMuPDF extracts PDF text](../backend/service/document_service.py) page by page. Pillow verifies images, which enter the reader as one page without a text layer. The reader can send pixels from scans to Gemini. Local passage search requires extracted text.
3. The [repository](../backend/service/document_repository.py) saves the owner, metadata, SHA-256 digest, numbered pages and original bytes in one transaction. The default chunk size is 1 MiB. The response contains the page text and document ID. The viewer fetches the original bytes separately.
4. `GET /api/documents/current` returns the account's latest active persistent upload, or 204. The [workspace](../frontend/assets/js/app.js) discards stale restoration responses if another upload or close action intervenes. Opening a document resets the chat and starts at page 1. Page number, ink, zoom and the Live conversation are transient.
5. Closing a document or signing out leaves uploads in storage. A new upload becomes current and older uploads remain stored. `DELETE /api/documents/{id}` removes an owned document, its pages, chunks and tutor turns. The database cascades those deletions. HTTP usage totals remain separate. Removing the latest document can make an older upload current again.

The [SQLite layer](../backend/service/db.py) uses WAL, foreign keys and a transaction per operation. New account uploads persist across restarts. The startup and once-per-minute cleanup applies only to expiring records. Keep the database directory on persistent storage if the server is redeployed. The default file is `backend/data/notelyzer.db`.

### Existing installations

The ownership schema upgrade assigns active unowned documents and unowned usage to the sole account only when exactly one account exists at upgrade time. File downloads check ownership before consulting any legacy source file. Unknown and foreign documents return 404. [Ownership tests](../backend/tests/test_document_ownership.py)

An [explicit import script](../backend/scripts/migrate_uploads_to_sqlite.py) supports older uploads with `pages.json` and source files. To inspect a legacy installation from the repository root, run the following command.

```text
python backend/scripts/migrate_uploads_to_sqlite.py --dry-run --root backend/data/uploads/demo --usage-file backend/data/usage.jsonl
```

The dry run counts readable metadata and usage rows. Verify that the original files are present and belong to the intended account before importing. A write requires an existing account supplied through `--owner-email` in place of `--dry-run`. The importer records completed migrations and leaves source files in place. A fresh install needs no import.

## Tutoring interfaces

| Interface | Behavior |
| --- | --- |
| `POST /api/voice/live-token` | FastAPI requests a single-use Google credential. The browser opens its own Live socket for typed questions, Explain actions and calls. |
| `POST /api/documents/{id}/supporting-passage` | Optional same-origin search over text in the authenticated account's open document. |
| `POST /api/tutor/term-hint` | Optional same-origin call to the local term helper after a completed answer. |
| `POST /api/tutor/ask` and `/api/tutor/ask-crop` | Separate HTTP clients can stream answers via server-sent events through the configured OpenRouter-compatible provider. Completed exchanges and usage are stored in SQLite. |
| `POST /api/voice/transcribe` and `/api/voice/speak` | Separate HTTP speech routes use OpenRouter for transcription and OpenRouter or Gemini for synthesis. |
| `GET /api/usage` | The account's recorded HTTP tutor requests, token totals and estimated cost. Direct Live traffic bypasses this ledger. |

The [HTTP tutor](../backend/controller/tutor_controller.py) uses recent document history plus neighboring pages. On a provider API error, the [text stream](../backend/service/ai_service.py) can try a fallback model before output begins. The crop route uses the configured vision model or text under the mark. The interactive browser routes both typing and voice through [Gemini Live](../frontend/assets/js/live-session.js).

## Roadmap

The current workspace opens the most recent document. A document library, saved ink and restoration of the last reading position remain future work. The [handwriting proposal](https://github.com/sourow/Notelyzer/blob/309acd901d4ac13d9e9bf3fef70f3cb73766cd10/plan/HANDWRITING_INLINE_SOLUTIONS.md) describes an opt-in preview for worked solutions that students could accept, correct or dismiss. It would require handwriting recognition, a separate annotation layer and persistence across page changes.
