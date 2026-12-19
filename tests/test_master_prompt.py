"""Check the published Zero to Launch build prompt independently of app behavior."""

from pathlib import Path
import re


PROMPT_PATH = Path(__file__).resolve().parents[1] / "plan" / "MASTER_PROMPT.md"
PROMPT = PROMPT_PATH.read_text(encoding="utf-8")


def assert_contains(*required: str) -> None:
    """Allow Markdown line wrapping and report all missing items together."""
    text = " ".join(PROMPT.split())
    missing = [value for value in required if value not in text]
    assert not missing, "Missing prompt requirements: " + ", ".join(missing)


def test_submission_limits_and_no_placeholders():
    assert len(PROMPT.split()) >= 150
    assert len(PROMPT) <= 20_000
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


def test_prepared_lesson_and_citation():
    assert_contains(
        "0–10 | Deploy FastAPI",
        "sample document and prepared explanation",
        "work with blank keys",
        "sample-plant-growth",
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


def test_transactional_sqlite_storage():
    assert_contains(
        "DATABASE_PATH=backend/data/notelyzer.db",
        "DB_CHUNK_SIZE_BYTES=1048576",
        "document_pages",
        "document_chunks",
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
        "POST /api/documents/{id}/supporting-passage",
        "{query,scope,anchor_page,term_hint?}",
        "at most two exact `{page,start,end,quote}`",
        "same-origin access",
    )


def test_live_token_constraints():
    assert_contains(
        "POST /api/voice/live-token",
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
        "Return only `{token,model}`",
        "client-safe 502",
    )


def test_live_watcher_and_question_dispatch():
    assert_contains(
        "BidiGenerateContentConstrained",
        "setupComplete",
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
        "stack the reader and tutor",
        "pinch zoom",
        "mouse/touch text selection",
        "normalized pen/highlighter strokes",
        "Undo one stroke",
        "Clear ink on page turns",
    )


def test_required_public_routes():
    assert_contains(
        "signed-out navigation and direct refresh",
        "`/`",
        "`/app`",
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
        "python -m pytest tests",
        "node --test frontend/tests/*.test.cjs",
        "LIVE_TEST_BROWSER",
        "fake mic and simulated Live messages",
        "two independent cookie sessions",
        "desktop and phone widths",
        "Exercise every visible button and link",
        "Compare the downloaded prompt with the saved input",
        "Record real and simulated results separately",
    )
