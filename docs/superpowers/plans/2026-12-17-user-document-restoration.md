# User Document Ownership and Restoration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Associate uploads with their authenticated user, keep account documents persistent, and restore the latest owned document after refresh or login until a new upload replaces it.

**Architecture:** Extend the existing SQLite schema with document and usage ownership plus a persistence flag. Require `user_id` through the existing repository interfaces, derive the current document from the latest active persistent upload, and restore it during the authenticated frontend bootstrap. No workspace-state table or browser-local document ID is introduced.

**Tech Stack:** FastAPI, stdlib `sqlite3`, existing Pydantic models, HTML/CSS/native ES modules, pytest, Node `node:test`, and the existing Chromium harness.

**Spec:** `docs/superpowers/specs/2026-12-17-user-document-restoration-design.md`

## Global Constraints

- Work directly in the current `hybrid-tutor-evidence` checkout; no commits or pushes unless separately approved.
- Do not change `demo/`, `plan/MASTER_PROMPT.md`, training code, vendored assets, or the 19 pre-existing prompt-contract failures.
- Every new upload uses the authenticated account's stable `user_id` and `persistent=1`.
- Older documents are retained, not automatically deleted; only the latest active persistent document is restored.
- Foreign or ownerless document access returns 404 before file streaming, SSE creation, or provider calls.
- Existing non-persistent documents retain the one-hour sliding expiry; persistent documents ignore expiry sweeps.
- Ownerless data is backfilled only when exactly one account exists; never guess an owner for multiple accounts.
- Close document remains local and does not delete the saved document. Page/ink/chat/draft restoration is out of scope.
- Preserve baseline verification: 126 backend tests and 51 frontend tests pass, two real Chromium scenarios pass, and supporting failures remain unchanged.

## Review Focus

- A user presents another account's document ID to file, delete, ask, crop, or passage routes: return 404 and perform no provider work.
- A persistent document has an old `expires_at`: it remains available after the sweeper, logout/login, and restart.
- A new upload occurs during an earlier restoration or viewer render: stale work must not reopen the older document.
- Legacy `source.*` and `pages.json` artifacts exist without an owner: they must not bypass ownership or be claimed implicitly.
- A second account logs in on the same browser: no previous account document or workspace state is restored.

### Task 1: Schema ownership, persistence, and sole-account backfill

**Files:**
- Modify: `backend/service/db.py`
- Modify: `backend/service/document_repository.py` (expiry sweep only)
- Create: `backend/tests/test_document_ownership.py`

**Interfaces:**
- Produces: nullable `documents.user_id`, `usage_logs.user_id`, `documents.persistent INTEGER DEFAULT 0`, supporting indexes, and sole-account backfill.

- [ ] **Step 1: Write failing schema tests**

Test an old database with one account, an active unowned document, and usage rows: after initialization, both are assigned to the account and the document is persistent. Test multiple accounts are not auto-assigned and persistent rows survive `sweep_expired()` while non-persistent rows still expire.

- [ ] **Step 2: Run tests to verify failure**

Run: `python -m pytest tests/test_document_ownership.py -q`
Expected: columns are missing and persistence is not implemented.

- [ ] **Step 3: Implement the idempotent upgrade**

Extend `_SCHEMA` and `_upgrade_auth_schema`. Add missing columns/indexes without altering existing rows except the explicit sole-account backfill. Change only the sweeper to ignore `persistent=1`.

- [ ] **Step 4: Run tests and the backend suite**

Run: `python -m pytest tests/test_document_ownership.py tests/test_sqlite_storage.py -q`, then `python -m pytest tests -q`.
Expected: all pass.

### Task 2: Enforce ownership across document, tutor, usage, and legacy paths

**Files:**
- Modify: `backend/service/document_repository.py`
- Modify: `backend/service/document_service.py`
- Modify: `backend/service/passage_service.py`
- Modify: `backend/service/usage_logger.py`
- Modify: `backend/controller/documents_controller.py`
- Modify: `backend/controller/tutor_controller.py`
- Modify: `backend/scripts/migrate_uploads_to_sqlite.py`
- Modify: `backend/tests/test_sqlite_storage.py`
- Modify: `backend/tests/test_ask_stream.py`
- Modify: `backend/tests/test_ask_crop.py`
- Modify: `backend/tests/test_e2e.py`
- Modify: `backend/tests/test_usage.py`
- Modify: `backend/tests/test_document_ownership.py`

**Interfaces:**
- Request-facing repository methods require keyword-only `user_id: str`.
- `store_upload(..., user_id)` writes `persistent=True`.
- `append(usage, *, user_id)` and `summarize(*, user_id)` scope usage.
- Live legacy migration requires `--owner-email`.

- [ ] **Step 1: Write failing two-account tests**

Assert A's document cannot be read, deleted, searched, asked about, cropped, or used for history/usage by B. Assert upload stores A as owner and `persistent=1`, history remains isolated, and legacy direct-source access cannot bypass ownership.

- [ ] **Step 2: Run tests to verify failure**

Run: `python -m pytest tests/test_document_ownership.py tests/test_sqlite_storage.py -q`
Expected: owner filters and user-scoped usage are absent.

- [ ] **Step 3: Implement mandatory ownership**

Thread `user_id` through every consumer. Remove `_HISTORY` and use owner-scoped SQLite history. Check ownership before legacy file responses. Remove request-time sidecar importing; make the migration script assign imported artifacts only to the explicitly named existing account.

- [ ] **Step 4: Run targeted and full backend tests**

Run: `python -m pytest tests/test_document_ownership.py tests/test_sqlite_storage.py tests/test_ask_stream.py tests/test_ask_crop.py tests/test_e2e.py tests/test_usage.py -q`, then the complete backend suite.
Expected: all pass; unauthorized provider mocks are never called.

### Task 3: Add the current-document endpoint

**Files:**
- Modify: `backend/service/document_repository.py`
- Modify: `backend/controller/documents_controller.py`
- Modify: `backend/tests/test_document_ownership.py`

**Interfaces:**
- `current_document(*, user_id: str) -> dict | None`
- `GET /api/documents/current`: 200 with upload-shaped metadata, or 204 when none exists.

- [ ] **Step 1: Write failing current-document tests**

Assert no document returns 204, first upload returns that document after a fresh login, second upload returns the newer document, another account receives 204, and old `expires_at` does not remove the persistent current document.

- [ ] **Step 2: Run tests to verify failure**

Run: `python -m pytest tests/test_document_ownership.py -q`
Expected: `/api/documents/current` is missing.

- [ ] **Step 3: Implement latest persistent lookup**

Select the newest active persistent document by `created_at DESC, id DESC` for the authenticated user and return its pages/metadata. Do not include ownerless or non-persistent rows.

- [ ] **Step 4: Run targeted and full backend tests**

Expected: all pass.

### Task 4: Restore the document during frontend bootstrap

**Files:**
- Modify: `frontend/assets/js/api.js`
- Modify: `frontend/assets/js/app.js`
- Modify: `frontend/assets/js/auth-bootstrap.js`
- Modify: `frontend/tests/upload-startup.test.cjs`
- Modify: `frontend/tests/auth.test.cjs`
- Create: `frontend/tests/workspace-restore.test.cjs`

**Interfaces:**
- `getCurrentDocument() -> Promise<document | null>`
- `restoreCurrentDocument() -> Promise<void>`
- Internal `showDocument(response)` is shared by upload and restoration.

- [ ] **Step 1: Write failing restoration tests**

Test 204 leaves the empty state unchanged, 200 opens the returned document and initializes chat/watcher, the newer upload is restored after replacement, and `workspaceReady` is set only after restoration finishes.

- [ ] **Step 2: Run tests to verify failure**

Run: `node --test frontend/tests/workspace-restore.test.cjs frontend/tests/auth.test.cjs frontend/tests/upload-startup.test.cjs`
Expected: restoration functions do not exist.

- [ ] **Step 3: Implement one shared open path**

Reuse the current post-upload behavior instead of duplicating it. Await restoration in `auth-bootstrap.js` before exposing readiness.

- [ ] **Step 4: Run the complete frontend suite and static backend tests**

Expected: all pass.

### Task 5: Real-browser acceptance, migration rehearsal, and documentation

**Files:**
- Modify: `backend/tests/live_browser.js`
- Modify: `backend/tests/test_live_browser.py` only if fixture setup requires it
- Modify: `plan/AI_Study_Workspace_Project_Architecture.md`
- Modify: `plan/HACKATHON_PROGRESS.md`

- [ ] **Step 1: Add and prove browser acceptance**

Exercise upload → reload → same document, replacement → reload → newer document, and account switch → empty upload state. Reuse the existing account cookie or log in rather than creating duplicates.

- [ ] **Step 2: Run complete verification**

Run backend and frontend suites, the real Chromium scenarios, and the supporting suite. Require zero new failures and exactly the approved 19 prompt-contract failures.

- [ ] **Step 3: Rehearse migration against a copy**

Back up the live database first. On the copy, verify sole-account ownership backfill, page/chunk counts, source SHA-256, persistence after sweeping, and current-document restoration. Do not mutate the live database during rehearsal.

- [ ] **Step 4: Review and document**

Run diff, whitespace, UTF-8/no-BOM, and secret checks. Record actual behavior, retention semantics, migration behavior, and fresh verification counts in current-state documentation. Dispatch one independent read-only review and fix Critical/Important findings with TDD.
