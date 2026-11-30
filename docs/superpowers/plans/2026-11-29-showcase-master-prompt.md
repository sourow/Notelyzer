# Showcase-First Master Prompt Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rewrite `plan/MASTER_PROMPT.md` so one approvals-only Codex run can build a working, testable showcase website around the complete sample → explanation → practice → audit journey.

**Architecture:** Reorganize the prompt into role/autonomy rules, a minute-10 keyless vertical slice, explicit backend contracts, a simple functional frontend, public evidence pages, required Live/HTTP behavior, and deferred enhancements. Reuse existing modules only where their current behavior matches the contracts; do not modify backend or frontend source in this work. Static prompt-contract tests protect every chunk, and a separately skipped-by-default Gemini auth-token smoke test checks provider access only after the owner configures a replacement key.

**Tech Stack:** Markdown Master Prompt, Python 3.11+, pytest, stdlib `urllib` for the opt-in provider smoke test.

**Spec:** `plan/ZERO_TO_LAUNCH.md`; approved showcase-first approach from the conversation; current `plan/MASTER_PROMPT.md` as the reuse baseline.

> **Status (verified 2026-11-30):** Tasks 1–3 and Task 4 Steps 1/2/4 are complete and verified by an independent session: 17 prompt-contract tests pass, live smoke correctly skipped (opt-in), prompt = 2,721 words / 19,609 characters (within the 20,000 limit), `git diff --check` clean, only `plan/MASTER_PROMPT.md` modified. Task 4 Step 3 remains owner-gated (requires a rotated key). Changes are uncommitted pending owner approval per the Global Constraints.

## Global Constraints

- Keep the prompt between 150 words and 20,000 characters, using the counting command in `plan/ZERO_TO_LAUNCH.md:21`.
- Build outside frozen `demo/`; preserve FastAPI/static same-origin deployment on Render and GitHub.
- Only simple approvals may be required; the prompt must assign roles and forbid clarifying questions for routine choices.
- Prioritize the judged sample → cited explanation → `34` hint → `20` retry → audit workflow.
- Remove detailed mobile engineering and recorded STT/TTS scope, but retain basic touch selection and a usable narrow-screen layout required by `ZERO_TO_LAUNCH.md:29`.
- Keep interruptible Live voice, microphone-denial typing, Prepared sample, and HTTP fallback in the required product scope.
- Never include secret values. The exposed chat key must not be used. Live tests read only a replacement key from the process environment.
- Do not modify `backend/` or `frontend/` source files. Do not perform Git mutations without explicit owner approval.

## Review Focus

- **Unresolved portal inputs:** only the two known challenge placeholders may remain; no new placeholders are allowed (`test_only_known_portal_placeholders_remain`).
- **False completeness:** every required route and cross-tier contract must be explicit rather than implied (`test_required_public_routes`, `test_practice_contract_is_machine_readable`).
- **Privacy crossover:** session ownership, provider consent, sample-history isolation, deletion, and private/public audit separation must coexist (`test_session_consent_and_ownership_contract`).
- **Scope creep:** mobile polish and recorded audio must not displace the judged workflow (`test_reduced_mobile_scope`, `test_recorded_audio_is_not_sprint_scope`).
- **Secret leakage and misleading live verification:** no credential values or response bodies may be printed; provider testing must be opt-in and limited to token issuance (`test_prompt_contains_no_secret_assignments`, skipped-by-default `test_gemini_auth_token_smoke`).

---

### Task 1: Submission Rules and Showcase Skeleton

**Files:**
- Create: `tests/test_master_prompt.py`
- Modify: `plan/MASTER_PROMPT.md`

**Interfaces:**
- Consumes: `plan/ZERO_TO_LAUNCH.md` prompt limits, rubric, and sprint checkpoints.
- Produces: prompt constants `PROMPT_PATH`, `PROMPT`, and section-based assertions reused by all later test tasks; a prompt skeleton containing roles, autonomy, scope, and the minute-10 judged slice.

- [x] **Step 1: Write failing submission/scope tests**

Create tests named:
- `test_prompt_length_is_submittable`: `150 <= len(PROMPT.split())` and `len(PROMPT) <= 20_000`.
- `test_only_known_portal_placeholders_remain`: bracketed uppercase placeholders are a subset of `{[EXACT PORTAL CHALLENGE TITLE], [EXACT PORTAL CHALLENGE DESCRIPTION]}`; empty is also valid.
- `test_roles_and_approvals_only_autonomy`: require backend, frontend, QA, security, and documentation roles plus no routine clarifying questions.
- `test_minute_ten_keyless_vertical_slice`: require the minute-10 checkpoint, `sample-algebra`, `p1-step2`, Prepared sample, citation navigation, and the exercise retry.
- `test_prompt_contains_no_secret_assignments`: reject nonblank `.env`-style key assignments and common credential/token patterns without embedding the exposed value.
- `test_no_frozen_demo_dependency`: forbid importing/copying runtime code from `demo/` while allowing the phrase “outside `demo/`”.

- [x] **Step 2: Run the tests and capture the expected failures**

Run: `python -m pytest tests/test_master_prompt.py -q -p no:cacheprovider`
Expected: failures for missing role assignments and incomplete keyless vertical-slice contracts; length and known-placeholder checks pass on the current prompt.

- [x] **Step 3: Rewrite the opening and first timed chunk**

Replace the introduction with concise backend/frontend/QA/security/documentation role assignments, routine-decision autonomy, OpenAI Codex/Render/GitHub declarations, secret-name declarations, and explicit outside-`demo/` behavior. Replace the first section with the minute-10 keyless sample slice and exact lesson/exercise content. State that the existing Render service is discovered through its integration, so no hidden URL or additional entrant instruction is needed.

- [x] **Step 4: Re-run the submission/scope tests**

Run: `python -m pytest tests/test_master_prompt.py -q -p no:cacheprovider`
Expected: all Task 1 tests pass and the prompt remains below 20,000 characters.

---

### Task 2: Backend and Cross-Tier Contracts

**Files:**
- Modify: `tests/test_master_prompt.py`
- Modify: `plan/MASTER_PROMPT.md`

**Interfaces:**
- Consumes: the Task 1 sample ID, step IDs, and role/scope skeleton.
- Produces: exact session/consent, document, citation, tutoring, practice, usage, and audit contracts consumed by the frontend/public-page sections.

- [x] **Step 1: Add failing backend-contract tests**

Add:
- `test_session_consent_and_ownership_contract`: require `POST /api/session`, provider-specific `POST /api/session/consent` and withdrawal, an HttpOnly/SameSite=Lax/Secure-on-HTTPS cookie, SQLite or equivalent atomic server state, owner checks on every private operation, and sample history keyed by session/document.
- `test_document_lifecycle_contract`: require 50 MiB bounded upload, four signatures, pixel bounds, random 12-hex IDs, atomic staging, `Cache-Control: no-store`, `DELETE /api/documents/{document_id}`, one-hour idle expiry, sweeps, and late-write invalidation.
- `test_tutor_stream_contract`: require `step?`, current/adjacent pages capped at 16,000 characters each, six completed Q&A pairs, safe SSE delta/done/error records, pre-delta fallback only, actual answering-model usage, and upstream disconnect cancellation.
- `test_practice_contract_is_machine_readable`: require JSON and multipart practice inputs, structured `{concept,citation:{page,step?},question,expectedAnswer,hint}`, an array of accepted answers, local normalization, same-exercise hint/retry, and no-key sample exercises.
- `test_citation_contract_is_machine_readable`: require one explicit inline citation grammar for indexed and unindexed pages, validation against the question snapshot, safe invalid-marker rendering, and click-to-focus behavior.

- [x] **Step 2: Run only the new tests and verify failure**

Run: `python -m pytest tests/test_master_prompt.py -q -p no:cacheprovider -k "session_consent or document_lifecycle or tutor_stream or practice_contract or citation_contract"`
Expected: each new test fails against the unrevised backend section.

- [x] **Step 3: Rewrite the backend chunk around explicit interfaces**

Specify a standard-library SQLite store (or an equally explicit atomic alternative), session and consent routes, private/public authorization, complete document lifecycle, tutor/SSE behavior, and practice schema. Define one compact citation grammar such as `[[cite:1:p1-step2]]` for indexed evidence and `[[cite:2]]` for page-only evidence. Require browsers to validate markers against the question snapshot and render invalid markers as plain text. Keep usage metering lightweight and record the actual answering model.

- [x] **Step 4: Run the backend and previous tests**

Run: `python -m pytest tests/test_master_prompt.py -q -p no:cacheprovider`
Expected: all current tests pass.

---

### Task 3: Functional Frontend, Voice, Public Evidence, and Reduced Scope

**Files:**
- Modify: `tests/test_master_prompt.py`
- Modify: `plan/MASTER_PROMPT.md`

**Interfaces:**
- Consumes: Task 2 API, citation, session/consent, and audit schemas.
- Produces: a simple usable frontend specification, required voice/fallback behavior, public routes, and audit event semantics.

- [x] **Step 1: Add failing frontend/public-contract tests**

Add:
- `test_required_public_routes`: assert presence of `/`, `/app`, `/demo-user`, `/admin`, `/demo-admin`, `/audit`, `/data`, `/security`, `/architecture`, `/docs`, `/presentation`, `/pitchdeck`, `/prompt`, and `/api/docs`; require direct refresh support and product/Swagger separation.
- `test_frontend_is_functional_showcase_not_design_project`: require a simple toolbar, reader, evidence panel, tutor composer, practice card, audit link, and shared public navigation; forbid detailed mobile polish terms such as pinch sharpening, safe-area tuning, and rotation choreography.
- `test_reduced_mobile_scope`: require basic touch selection and a usable narrow-screen stacked layout while excluding detailed mobile engineering requirements.
- `test_voice_and_http_fallback_are_required`: require constrained Live token, mic-off typing, separate mic permission, audible interruption, stale-frame rejection, OpenRouter SSE fallback, draft preservation, and no automatic replay.
- `test_audit_event_lifecycle_is_deterministic`: require browser-generated UUIDs for `id` and `attemptId`, ISO timestamps, explicit type/outcome/mode enums, per-action deduplication with intentional retries, sessionStorage allowlisting, deep links, and Clear this tab’s trail.
- `test_recorded_audio_is_not_sprint_scope`: forbid required `/audio/transcriptions` and `/audio/speech` work in the 60-minute scope.

- [x] **Step 2: Run only the new tests and verify failure**

Run: `python -m pytest tests/test_master_prompt.py -q -p no:cacheprovider -k "public_routes or functional_showcase or reduced_mobile or voice_and_http or audit_event or recorded_audio"`
Expected: failures for missing public routes, audit semantics, provider routing, and reduced-scope rules.

- [x] **Step 3: Rewrite frontend, voice, and public-evidence chunks**

Describe a simple usable desktop-first interface and basic narrow-screen stacking rather than visual polish. Reuse the existing PDF.js rendering, selection, desktop ink/crop, PCM, and cleanup helpers only when they satisfy the contracts. Require keyboard step selection, basic touch selection, pen marking, typed Explain, audible Live interruption, HTTP fallback, and Prepared sample behavior. Specify simple static/public pages with direct refresh, read-only synthetic classroom data, and private-content exclusion. Define the audit enums and event-ID/deduplication lifecycle exactly.

- [x] **Step 4: Run all prompt-contract tests**

Run: `python -m pytest tests/test_master_prompt.py -q -p no:cacheprovider`
Expected: all tests pass with at least 150 words and no more than 20,000 characters.

---

### Task 4: Optional Provider Smoke, Full Verification, and Review

**Files:**
- Create: `tests/test_gemini_live_smoke.py`
- Modify if needed for clarity only: `plan/MASTER_PROMPT.md`

**Interfaces:**
- Consumes: `RUN_LIVE_PROVIDER_TESTS=1`, replacement `GEMINI_API_KEY`, and optional `GEMINI_LIVE_MODEL` from the process environment only.
- Produces: an opt-in Google auth-token issuance smoke test; it does not claim audible conversation or a generated website was tested.

- [x] **Step 1: Add the opt-in live-provider smoke test**

Skip unless `RUN_LIVE_PROVIDER_TESTS=1` and a nonempty `GEMINI_API_KEY` exist. POST the constrained setup from the prompt to `https://generativelanguage.googleapis.com/v1beta/auth_tokens` with a 20-second timeout. Assert HTTP 200 and an `auth_tokens/` name. Never print the key, token, request, or response body. Do not load `backend/.env` implicitly, so the exposed chat key cannot be consumed accidentally.

- [x] **Step 2: Verify deterministic behavior without provider access**

Run: `python -m pytest tests -q -p no:cacheprovider`
Expected: all static prompt tests pass; the live-provider smoke reports skipped because opt-in/environment credentials are not set.

- [ ] **Step 3 (owner-gated, not run): Optionally run the provider smoke after the owner configures a replacement key**

Run only when the owner has rotated and locally exported the replacement key. In PowerShell, save the prior opt-in value, set it for this command, and restore it in `finally`:
`$previous = $env:RUN_LIVE_PROVIDER_TESTS; try { $env:RUN_LIVE_PROVIDER_TESTS = '1'; python -m pytest tests/test_gemini_live_smoke.py -q -p no:cacheprovider -s } finally { $env:RUN_LIVE_PROVIDER_TESTS = $previous }`
Expected on valid model access: one passed auth-token smoke. On missing access: report the failure safely and do not claim Live was verified. Do not use the pasted chat key.

- [x] **Step 4: Run final checks and inspect the complete diff**

Run:
- `python -m pytest tests -q -p no:cacheprovider`
- `python -c "from pathlib import Path; s=Path('plan/MASTER_PROMPT.md').read_text(encoding='utf-8'); print(len(s.split()), 'words,', len(s), 'characters')"`
- `git diff --check`
- `git diff -- plan/MASTER_PROMPT.md tests docs/superpowers/plans/2026-11-29-showcase-master-prompt.md`

Expected: tests pass, length remains within limits, no whitespace errors appear, and no backend/frontend source or secret files changed. Report the two portal placeholders as owner-supplied submission inputs if still present and distinguish static/provider results from unexecuted Codex-build verification.
