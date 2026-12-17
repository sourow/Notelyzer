# User-Owned Persistent Document Restoration Design

## Intent

Associate every new upload with the authenticated account that uploaded it, preserve account documents across logout/login and service restarts, and reopen the user's latest document until they upload another one.

## Verified Current State

- SQLite stores document metadata, extracted pages, and original source chunks, but `documents` has no `user_id`.
- Document creation and access use a one-hour idle expiry, so saved documents are eventually swept.
- The browser opens documents only after upload; refresh starts with `No document`.
- File reads, deletion, passage search, tutor history, and usage are document-ID or globally scoped, not account scoped.
- Legacy files can be served before a SQLite ownership check could run.
- The live database currently contains one account, one active unowned document, and six unowned usage rows.

## Goals

- Store a stable `user_id` on every new document.
- Make account-owned documents persistent instead of expiring after one hour.
- Restore the latest active persistent document owned by the authenticated user.
- Return an empty state when the user has no current document.
- Replace the restored document automatically after a new upload.
- Enforce the same ownership on file reads, deletion, passage lookup, tutor requests, history, and usage.
- Preserve existing upload, viewer, watcher, tutor, voice, and logout behavior.
- Assign the sole existing account's unowned document and usage rows to that account during schema upgrade.

## Non-Goals

- A document library, list, search UI, or manual document switching.
- Automatic deletion of older documents after a new upload.
- Restoring page number, ink, chat, draft, zoom, or microphone state.
- Per-user AI quotas, CSRF machinery, throttling, OAuth, or roles.
- Changing the frozen `demo/` application.

## Anti-Goals

- Using `session_id` as document ownership; sessions rotate and expire.
- Storing the only document reference in browser local storage.
- Automatically assigning ownerless data when multiple accounts exist.
- Allowing legacy source paths to bypass an ownership check.

## Approaches

### Chosen: latest persistent document per user

Add `documents.user_id`, `documents.persistent`, and `usage_logs.user_id`. `GET /api/documents/current` returns the latest active persistent document for the authenticated user, or `204 No Content`. New uploads use `persistent=1`; older documents remain stored but only the latest is restored.

This is the smallest design that meets the requirement and needs no workspace-state table.

### Alternative: explicit workspace state

A `workspace_state(user_id, current_document_id, updated_at)` table would support future manual document selection but adds unnecessary schema and transactional complexity now.

### Rejected: browser-only restoration

A localStorage document ID would not work reliably across devices or account switches and would not establish server-side ownership.

## Backend Design

Extend the idempotent schema upgrade:

- `documents.user_id TEXT`
- `documents.persistent INTEGER NOT NULL DEFAULT 0`
- `usage_logs.user_id TEXT`
- indexes for current-document and per-user usage queries

When exactly one account exists during the upgrade, assign active ownerless documents and ownerless usage rows to it and make those documents persistent. With zero or multiple accounts, leave ownerless rows unassigned.

Repository interfaces require keyword-only `user_id` for request-facing operations. Foreign or ownerless documents return `FileNotFoundError`, translated to `404` by controllers.

`create_document(..., user_id, persistent=False)` preserves legacy behavior by default; the authenticated upload path explicitly uses `persistent=True`. Expiry sweeping ignores persistent documents. Non-persistent documents retain the existing one-hour sliding expiry.

Add:

```text
GET /api/documents/current
200 → the same metadata shape returned by upload
204 → no active persistent document for this account
```

Scope tutor history through the parent document owner and remove the process-global `_HISTORY` cache in favor of SQLite-backed history. Add `user_id` to usage inserts and summaries.

Check ownership before either legacy `FileResponse` or SQLite chunk streaming. Request-time legacy sidecar importing is removed; only the explicit migration script can import legacy artifacts, and live migration requires `--owner-email`.

## Frontend Design

Add `getCurrentDocument()` to `api.js`. It returns a document payload for 200, `null` for 204, and throws other errors.

Extract the existing post-upload document-opening path into one internal `showDocument(response)` function used by both upload and restoration. Export `restoreCurrentDocument()` from `app.js`.

After `/api/auth/me` succeeds, `auth-bootstrap.js` dynamically imports `app.js`, awaits `restoreCurrentDocument()`, and only then sets `workspaceReady`. A 204 leaves the existing empty upload state unchanged. Close document remains local; refresh restores the saved current document.

## Migration and Compatibility

- Back up the live database before running the upgraded application.
- Validate migration against a copy: one account and its active unowned document/usage rows become owned and persistent.
- Existing non-persistent legacy behavior remains available for compatibility tests.
- Existing route tests use an isolated test user through the dependency override; dedicated ownership tests use real registered accounts and cookies.

## Acceptance Tests

- Two accounts cannot read, delete, search, tutor against, or view usage/history for each other's documents.
- Persistent documents survive expiry sweeps, logout/login, and service restart.
- Current returns the latest owned document after a second upload.
- Another account receives 204 for current.
- Legacy source files cannot bypass ownership.
- The frontend opens a returned document on refresh, opens nothing on 204, and opens the newer document after replacement.
- Real Chromium verifies upload → reload → same document, replacement → reload → new document, and account switch → empty state.
- Existing backend, frontend, and browser suites remain green; the approved pre-existing prompt-contract failures remain unchanged.
