"""Machine-checkable contracts for the Zero to Launch Master Prompt.

These tests validate the prompt artifact, not the behavior of a website generated
from it. Consumer-oriented buildability still requires a separate review.
"""

from pathlib import Path
import re


PROMPT_PATH = Path(__file__).resolve().parents[1] / "plan" / "MASTER_PROMPT.md"
PROMPT = PROMPT_PATH.read_text(encoding="utf-8")
KNOWN_PORTAL_PLACEHOLDERS = {
    "[EXACT PORTAL CHALLENGE TITLE]",
    "[EXACT PORTAL CHALLENGE DESCRIPTION]",
}


def assert_contains(*required: str) -> None:
    """Report every missing contract instead of stopping at the first one."""
    missing = [value for value in required if value not in PROMPT]
    assert not missing, "Missing prompt contracts: " + "; ".join(missing)


def test_prompt_length_is_submittable():
    assert len(PROMPT.split()) >= 150
    assert len(PROMPT) <= 20_000


def test_only_known_portal_placeholders_remain():
    placeholders = set(re.findall(r"\[[A-Z][A-Z0-9 _-]+\]", PROMPT))
    assert placeholders <= KNOWN_PORTAL_PLACEHOLDERS


def test_roles_and_approvals_only_autonomy():
    assert_contains(
        "backend engineer",
        "frontend engineer",
        "QA engineer",
        "security reviewer",
        "documentation writer",
        "Do not ask clarifying questions for routine choices",
        "Approve, Continue, Yes, Deploy or Run",
    )


def test_minute_ten_keyless_vertical_slice():
    assert_contains(
        "Minutes 0–10",
        "zero keys",
        "sample-algebra",
        "p1-step2",
        "Prepared sample",
        "Try a similar problem",
        "View audit entry",
        "34",
        "20",
    )


def test_prompt_contains_no_secret_assignments():
    assignment = re.compile(
        r"^\s*[A-Z][A-Z0-9_]*(?:API_KEY|SECRET|TOKEN)[A-Z0-9_]*\s*=\s*(.*)$"
    )
    for line in PROMPT.splitlines():
        match = assignment.match(line)
        if match:
            value = match.group(1).split("#", 1)[0].strip()
            assert value in {"", "''", '""'}, "Prompt contains a nonblank secret assignment"

    credential_patterns = (
        r"AIza[0-9A-Za-z_-]{20,}",
        r"sk-[A-Za-z0-9]{20,}",
        r"ghp_[A-Za-z0-9]{20,}",
    )
    for pattern in credential_patterns:
        assert not re.search(pattern, PROMPT), "Prompt contains a credential-like value"


def test_no_frozen_demo_dependency():
    forbidden = (
        "from demo/",
        "import demo/",
        "copy demo/",
        "copying demo/",
        "depend on demo/",
        "reuse demo/",
    )
    lowered = PROMPT.lower()
    assert not any(value in lowered for value in forbidden)
    assert "outside `demo/`" in PROMPT


def test_session_consent_and_ownership_contract():
    assert_contains(
        "POST /api/session",
        "POST /api/session/consent",
        "DELETE /api/session/consent/{provider}",
        "notelyzer_session",
        "HttpOnly",
        "SameSite=Lax",
        "Secure on HTTPS",
        "SQLite",
        "session_id",
        "every private operation",
        "provider-specific consent",
        "shared samples",
        "Session and consent records do not require storage consent",
        "storage consent gates uploads and persisted tutor history",
        "Create the cookie only when no valid session exists; otherwise reuse the consented session",
    )


def test_document_lifecycle_contract():
    assert_contains(
        "MAX_UPLOAD_MB=50",
        "limit+1",
        "PDF/JPEG/PNG/WebP",
        "decoded pixels",
        "12-character lowercase hex",
        "Atomically rename",
        "Cache-Control: no-store",
        "DELETE /api/documents/{document_id}",
        "one idle hour",
        "startup and periodically",
        "Discard late writes after deletion",
    )


def test_tutor_stream_contract():
    assert_contains(
        "step?",
        "16,000 characters",
        "HISTORY_TURNS=6",
        "text/event-stream",
        '{type:"delta",text}',
        '{type:"done",usage:{input,output}}',
        '{type:"error",message}',
        "before the first delta",
        "Cancel upstream on disconnect",
        "model that answered",
    )


def test_practice_contract_is_machine_readable():
    assert_contains(
        "POST /api/tutor/practice",
        "JSON",
        "multipart",
        "{concept,citation:{page,step?},question,expectedAnswer,hint}",
        "array of accepted strings",
        "normalizes spacing/minus",
        "same exercise",
        "without a key",
    )


def test_citation_contract_is_machine_readable():
    assert_contains(
        "[[cite:1:p1-step2]]",
        "[[cite:2]]",
        "question snapshot",
        "invalid markers as plain text",
        "click to focus",
    )


def test_required_public_routes():
    assert_contains(
        "`/`, `/app`, `/demo-user`",
        "`/admin`, `/demo-admin`",
        "`/audit`",
        "`/data`, `/security`",
        "`/architecture`, `/docs`",
        "`/presentation`, `/pitchdeck`",
        "`/prompt`",
        "`/api/docs`",
        "direct links and refresh",
        "product docs at `/docs`",
    )


def test_frontend_is_functional_showcase_not_design_project():
    assert_contains(
        "toolbar",
        "reader",
        "evidence",
        "composer",
        "practice card",
        "audit link",
        "shared public navigation",
        "rather than visual polish",
    )
    lowered = PROMPT.lower()
    for removed_detail in ("pinch", "safe-area", "rotation"):
        assert removed_detail not in lowered


def test_reduced_mobile_scope():
    assert_contains(
        "basic touch selection",
        "≤900 px",
        "stack the reader above the tutor",
    )
    lowered = PROMPT.lower()
    for removed_detail in ("pinch", "safe-area", "rotation"):
        assert removed_detail not in lowered


def test_voice_and_http_fallback_are_required():
    assert_contains(
        "BidiGenerateContentConstrained",
        "turnComplete:false",
        "mic permission separately",
        "mic-off",
        "stops playback",
        "discards late frames",
        "OpenRouter consent",
        "/api/tutor/ask-crop",
        "split UTF-8 and SSE records",
        "restore the draft",
        "Never auto-replay",
    )


def test_audit_event_lifecycle_is_deterministic():
    assert_contains(
        "crypto.randomUUID()",
        "new Date().toISOString()",
        "explanation|attempt|hint|completion",
        "shown|correct|incorrect|first_try|after_hint",
        "live|http|prepared",
        "once per user action",
        "intentional retries receive fresh IDs",
        "sessionStorage",
        "deep-link",
        "Clear this tab’s trail",
        "completed answer → `explanation/shown`",
        "each submission → `attempt/correct|incorrect`",
        "a miss → `hint/shown`",
        "first success emits one `completion/first_try` when no hint occurred, otherwise `completion/after_hint`",
        "retries share `attemptId` but receive fresh event IDs",
    )


def test_recorded_audio_is_not_sprint_scope():
    assert "Do not build recorded STT/TTS" in PROMPT
    assert "/audio/transcriptions" not in PROMPT
    assert "/audio/speech" not in PROMPT


def test_withdrawal_is_provider_specific():
    assert_contains(
        "withdrawal ends that provider’s calls",
        "blocks transfers to that provider only until renewed consent",
        "independently consented fallback providers and Prepared sample remain available",
    )


def test_verification_work_is_front_loaded():
    assert_contains(
        "Write and run backend/frontend/failure tests during Minutes 10–35",
        "Run evidence checks during Minutes 35–50",
        "Minutes 50–60 are reserved for",
        "complete judged walkthrough",
        "signed-out route refreshes",
        "prompt-byte comparison",
    )
    final_checkpoint = PROMPT.split("## 4.", 1)[1]
    assert "pytest backend/tests" not in final_checkpoint
    assert "With credentials type mic-off" not in final_checkpoint
