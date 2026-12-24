"""Check the published Zero to Launch build prompt independently of app behavior."""

from pathlib import Path
import re


PROMPT_PATH = (
    Path(__file__).resolve().parents[1] / "plan" / "prompt" / "MASTER_PROMPT.md"
)
PROMPT = PROMPT_PATH.read_text(encoding="utf-8")


def assert_contains(*required: str) -> None:
    """Allow Markdown line wrapping and report all missing items together."""
    text = " ".join(PROMPT.split())
    missing = [value for value in required if value not in text]
    assert not missing, "Missing prompt requirements: " + ", ".join(missing)


def test_submission_limits_and_no_placeholders():
    assert len(PROMPT.split()) >= 150
    assert len(PROMPT) <= 35_000
    assert not re.findall(r"\[[A-Z][A-Z0-9 _-]+\]", PROMPT)


def test_prompt_contains_no_secret_assignments():
    # Check Markdown inline settings as well as standalone environment examples.
    assignment = re.compile(
        r"\b[A-Z_0-9]*(?:API_KEY|SECRET|TOKEN)[A-Z_0-9]*\s*=\s*([^\s`#]*)"
    )
    for line in PROMPT.splitlines():
        for value in assignment.findall(line):
            assert value in {"", "''", '""'}, "Prompt contains a nonblank secret assignment"

    credential_patterns = (
        r"AIza[0-9A-Za-z_-]{20,}",
        r"sk-[A-Za-z0-9_-]{20,}",
        r"ghp_[A-Za-z0-9]{20,}",
    )
    for pattern in credential_patterns:
        assert not re.search(pattern, PROMPT), "Prompt contains a credential-like value"


def test_independent_build_and_approval_rules():
    assert_contains(
        "fresh project outside `demo/`",
        "server-locked 60-minute final",
        "Approve, Continue, Yes, Deploy or Run",
        "Make routine choices autonomously",
        "backend engineer, reader integrator and QA owner",
    )
    assert not re.search(
        r"\b(?:from|import|copy|copying|depend on|reuse)\s+`?demo/", PROMPT, re.I
    )


def test_phased_execution_protocol():
    assert_contains(
        "plan/architecture/AI_Study_Workspace_Project_Architecture.md",
        "plan/architecture/DOCUMENT_WATCHER_SPEC.md",
        "plan/architecture/HYBRID_TUTOR.md",
        "Never auto-advance",
        "STOP and wait for my next command",
        "## Phase 1",
        "## Phase 2",
        "## Phase 3",
        "## Phase 4",
        "## Phase 5",
        "## Phase 6",
    )


def test_prepared_lesson_and_citation():
    assert_contains(
        "Phase 1 | 0–10 min",
        "Deploy FastAPI and workspace to Render",
        "sample document and prepared explanation",
        "work with blank keys",
        "sample-plant-growth",
        "deterministically with PyMuPDF",
        "Prepared sample",
        "page 1 step 2",
        "separates evidence from inference",
        "Cite and focus the originating page and line",
    )


def test_session_and_consent_contract():
    assert_contains(
        "`POST /api/session`",
        "reuses a valid session",
        "both grants initially false",
        "HttpOnly, SameSite=Lax and Secure on HTTPS",
        "POST /api/session/consent",
        "{provider,accepted}",
        "storage consent on the upload route",
        "Google consent on the token route",
        "403 if missing or withdrawn",
    )


def test_consent_withdrawal_and_private_data_isolation():
    assert_contains(
        "cancel pending setup",
        "close the active socket and microphone in all open app tabs",
        "Block fresh tokens until renewed consent",
        "On storage withdrawal delete",
        "private transcript in browser memory",
        "Exclude private uploads and their contents from public evidence and logs",
        "unique private test phrase",
    )


def test_document_validation_and_ownership():
    assert_contains(
        "POST /api/documents/upload",
        "MAX_UPLOAD_MB=50",
        "limit plus one byte",
        "PDF/JPEG/PNG/WebP by signature",
        "16,000,000 pixels",
        "GET /api/documents/{document_id}/file",
        "DELETE /api/documents/{document_id}",
        "404 for invalid, foreign, expired or deleted IDs",
        "one-hour idle expiry",
        "startup and every minute",
    )


def test_account_auth_and_persistent_restore():
    assert_contains(
        "POST /api/auth/register",
        "POST /api/auth/login",
        "GET /api/auth/me",
        "POST /api/auth/logout",
        "PBKDF2-SHA256",
        "notelyzer_session",
        "`/login.html`",
        "redirecting signed-in users to `/app`",
        "keep `/app` usable for read-only `sample-plant-growth`",
        "auth-bootstrap.js",
        "GET /api/documents/current",
        "persistent=1",
        "Toolbar Close clears workspace",
        "uploadVersion",
        "schema:document-ownership-v1",
        "backend/scripts/migrate_uploads_to_sqlite.py",
        "--dry-run",
        "--owner-email",
    )


def test_transactional_sqlite_storage():
    assert_contains(
        "DATABASE_PATH=backend/data/notelyzer.db",
        "DB_CHUNK_SIZE_BYTES=1048576",
        "users",
        "document_pages",
        "document_chunks",
        "tutor_turns",
        "usage_logs",
        "migration_sources",
        "rolling back all rows on failure",
        "exact source bytes and SHA-256",
        "Cache-Control: no-store",
        "migration idempotency",
    )


def test_local_term_helper_and_passage_lookup():
    assert_contains(
        "LOCAL_EVIDENCE_ENABLED=0",
        "LOCAL_TERM_HELPER_ENABLED=0",
        "OLLAMA_BASE_URL=http://127.0.0.1:11434",
        "POST /api/tutor/term-hint",
        "320-Unicode-character excerpt",
        "one-to-five-word verbatim check",
        "Copy one explicitly named subject term that identifies the concept being explained.",
        "POST /api/documents/{id}/supporting-passage",
        "{query,scope,anchor_page,term_hint?}",
        "at most two exact `{page,start,end,quote}`",
        "same-origin access",
        "context_ref",
        "voiceActivity",
        "toolCallCancellation",
        "Source · PDF page",
    )


def test_local_conversation_memory_runtime_only():
    assert_contains(
        "LOCAL_MEMORY_ENABLED=0",
        "MEMORY_UPDATE_EVERY_TURNS=5",
        "document_memory",
        "/api/documents/{id}/memory",
        "{turns:[{role,page,text}]}",
        "{summary,turn_count,updated_at}",
        "`Topics`, `Struggles`, `Resolved`, `Next`",
        "NO_UPDATE",
        "You update concise study-session memory for a student reading a document with a tutor.",
        "Move resolved confusions from Struggles to Resolved.",
        "memory-client.js",
        "every 5 completed chats",
        "flush on call end or document close",
        "memory_enabled",
    )
    assert "train_lora.py" not in PROMPT
    assert "training/corpus.py" not in PROMPT


def test_optional_http_tutor_and_speech_routes():
    assert_contains(
        "POST /api/tutor/ask",
        "POST /api/tutor/ask-crop",
        "GET /api/usage",
        "POST /api/voice/transcribe",
        "POST /api/voice/speak",
    )


def test_live_token_constraints():
    assert_contains(
        "POST /api/voice/live-token",
        "signed-out `sample-plant-growth` sessions and authenticated accounts",
        "document_evidence=1",
        "find_supporting_passage",
        "Sec-Fetch-Site: cross-site",
        "uses: 1",
        "`newSessionExpireTime` one minute ahead",
        "`expireTime` 30 minutes ahead",
        "bidiGenerateContentSetup",
        "models/gemini-3.8-live",
        'generationConfig.responseModalities:["AUDIO"]',
        "inputAudioTranscription:{}",
        "outputAudioTranscription:{}",
        "contextWindowCompression:{slidingWindow:{}}",
        "Google grant after the upstream request",
        "`{token,model}`",
        "document_evidence:true",
        "term_helper",
        "client-safe 502",
    )


def test_live_watcher_and_question_dispatch():
    assert_contains(
        "BidiGenerateContentConstrained",
        'ws.binaryType = "arraybuffer"',
        "TextDecoder",
        "setupComplete",
        "nextAudioTime",
        "toolResponse",
        "one token and one socket",
        "current/adjacent text",
        "16,000 characters per page",
        "turnComplete:false",
        "Questions and Explain actions use `turnComplete:true`",
        "serverContent.inputTranscription.text",
        "serverContent.outputTranscription.text",
        "Bind answers and citations to the page and step at question time",
    )


def test_live_interruption_and_outage_recovery():
    assert_contains(
        "Stop playback on interruption",
        "release tracks (including late grants)",
        "Ignore late frames",
        "Retry with a fresh token",
        "Never replay a sent turn automatically",
        "A denied microphone still permits typing",
    )


def test_reader_mobile_and_ink_requirements():
    assert_contains(
        "--scale-factor",
        "never resize `#ink-canvas` on zoom",
        "redrawAll()",
        "docScaleX = doc.width / inkCanvas.width",
        "stack the reader and tutor",
        "pinch zoom",
        "mouse/touch text selection",
        "touch-drag on PDF.js spans",
        "normalized pen/highlighter strokes",
        "Undo one stroke",
        "Clear ink on page turns",
        "#upload-document-btn",
        "?v=",
        "#call-connection",
        "Connected",
        "Disconnected",
    )


def test_required_public_routes():
    assert_contains(
        'docs_url="/api/docs"',
        "signed-out navigation and direct refresh",
        "`/`",
        "`/app`",
        "`/login.html`",
        "`/data`",
        "`/security`",
        "`/architecture`",
        "`/docs`",
        "`/presentation`",
        "`/pitchdeck`",
        "`/prompt`",
        "`/api/docs`",
    )


def test_verification_and_handoff():
    assert_contains(
        "python -m pytest -q backend/tests tests",
        "node --test frontend/tests/*.test.cjs",
        "LIVE_TEST_BROWSER",
        "restore_browser.js",
        "fake mic and simulated Live messages",
        "two independent cookie sessions",
        "desktop and phone widths",
        "Exercise every visible button and link",
        "Compare the downloaded prompt with the saved input",
        "Record real and simulated results separately",
    )
