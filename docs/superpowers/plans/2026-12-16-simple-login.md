# Simple Login Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a simple email/password login gate to the main Notelyzer application using the existing SQLite database.

**Architecture:** Reuse the existing unused `sessions` table for server-side login sessions and add a `users` table. Protect the existing API routers with one FastAPI dependency, and bootstrap the existing frontend only after `/api/auth/me` succeeds. This is an access gate for the current shared workspace, not per-user document isolation.

**Tech Stack:** FastAPI, Pydantic, stdlib `sqlite3`, PBKDF2 password hashing, opaque cookies, HTML/CSS/ES modules, pytest, Node `node:test`.

**Spec:** The owner-approved simplified login scope in the conversation, preserving all existing application behavior outside authentication.

## Global Constraints

- Work directly in the current `hybrid-tutor-evidence` checkout; no commits unless separately approved.
- Do not change `demo/`, `plan/MASTER_PROMPT.md`, vendored assets, training code, or the 19 pre-existing prompt-contract failures.
- Keep the existing document/history/usage behavior unchanged; no per-user ownership, CSRF framework, throttling, OAuth, reset flow, or role system.
- Hash passwords with stdlib PBKDF2 and a random salt; never store plaintext passwords.
- Use opaque random session tokens in an HttpOnly SameSite=Lax cookie, Secure on HTTPS.
- Preserve the baseline: 110 backend tests pass with 2 skips, 43 frontend tests pass, and the supporting suite retains exactly its existing 19 failures.

## Review Focus

- Existing databases need an idempotent `sessions.user_id` upgrade without damaging runtime data.
- Existing API tests must still exercise their routes with an isolated test identity while dedicated auth tests use the real dependency.
- The static login/bootstrap module graph must load every referenced asset.
- Logout must revoke the server session and return the browser to `/login.html`.

### Task 1: SQLite users and authentication service

**Files:**
- Modify: `backend/service/db.py`
- Create: `backend/service/auth_service.py`
- Create: `backend/tests/test_auth_service.py`

**Interfaces:**
- Produces: `register(email, password) -> (user, token)`, `login(email, password) -> (user, token) | None`, `get_user_by_session(token) -> user | None`, and `logout(token) -> None`.

- [ ] Write failing tests for registration, normalized duplicate rejection, wrong-password rejection, session lookup, seven-day expiry, logout, and an existing `sessions` table lacking `user_id`.
- [ ] Run `python -m pytest tests/test_auth_service.py -q` and confirm failure because the service/schema do not exist.
- [ ] Implement the idempotent schema upgrade and minimal authentication service using stdlib PBKDF2, `secrets`, and SQLite.
- [ ] Run `python -m pytest tests/test_auth_service.py -q` and confirm success.

### Task 2: Authentication routes and API gate

**Files:**
- Create: `backend/models/auth.py`
- Create: `backend/controller/auth_controller.py`
- Modify: `backend/app.py`
- Modify: `backend/conftest.py`
- Create: `backend/tests/test_auth.py`

**Interfaces:**
- Produces: `POST /api/auth/register`, `POST /api/auth/login`, `GET /api/auth/me`, `POST /api/auth/logout`, and `require_user(request)`.
- Cookie: `notelyzer_session`, HttpOnly, SameSite=Lax, Path=/, Secure on HTTPS, seven-day Max-Age.

- [ ] Write failing HTTP tests for register/login/me/logout, duplicate and invalid login responses, cookie behavior, protected business routes, and public health.
- [ ] Run `python -m pytest tests/test_auth.py -q` and confirm the auth routes are missing.
- [ ] Implement the routes and dependency, protect document/tutor/voice routers, and give legacy tests an isolated dependency identity while dedicated auth tests exercise the real dependency.
- [ ] Run `python -m pytest tests/test_auth.py tests/test_health.py -q`, then the complete backend suite, and confirm success.

### Task 3: Login page, session bootstrap, and logout

**Files:**
- Create: `frontend/login.html`
- Create: `frontend/assets/js/auth.js`
- Create: `frontend/assets/js/auth-bootstrap.js`
- Create: `frontend/assets/js/login.js`
- Create: `frontend/tests/auth.test.cjs`
- Modify: `frontend/index.html`
- Modify: `frontend/assets/css/style.css`
- Modify: `frontend/tests/module-version.test.cjs`
- Modify: `backend/tests/test_frontend.py`

**Interfaces:**
- Produces: `getCurrentUser()`, `login(email, password)`, `register(email, password)`, and `logout()` in `auth.js`.

- [ ] Write failing browser-module tests for unauthenticated redirect, successful workspace import, login failure, registration/login success, and logout navigation.
- [ ] Run `node --test frontend/tests/auth.test.cjs` and confirm failure because the modules do not exist.
- [ ] Implement the static login/registration page, auth request module, bootstrap, and toolbar account/logout UI without changing existing workspace modules.
- [ ] Run the complete frontend suite and backend static-frontend tests and confirm success.

### Task 4: Full verification and current-state documentation

**Files:**
- Modify: `plan/AI_Study_Workspace_Project_Architecture.md`
- Modify: `plan/HACKATHON_PROGRESS.md`

- [ ] Run the complete backend and frontend suites.
- [ ] Run the supporting suite and confirm exactly the same 19 pre-existing prompt-contract failures remain, with no additional failure.
- [ ] Review the diff for secrets, runtime data, accidental changes, and UTF-8/BOM issues.
- [ ] Record the implemented login scope and actual verification results in current-state documentation.
