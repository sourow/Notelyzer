"""Focused rubric checks for the substitute-scheduling Master Prompt."""

from pathlib import Path
import re


PROMPT = (Path(__file__).resolve().parents[1] / "plan" / "MASTER_PROMPT.md").read_text(
    encoding="utf-8"
)


def require(*values: str) -> None:
    missing = [value for value in values if value not in PROMPT]
    assert not missing, "Missing rubric contracts: " + "; ".join(missing)


def test_submission_limits_and_no_placeholders():
    assert len(PROMPT.split()) >= 150
    assert len(PROMPT) <= 20_000
    assert not re.findall(r"\[[A-Z][A-Z0-9 _-]+\]", PROMPT)


def test_seeded_demo_workflow_and_role_identities():
    require(
        "School Admin",
        "Substitute",
        "without signing in",
        "one school",
        "one open absence",
        "valid credential",
        "completed onboarding",
        "full-shift availability",
        "expired credential",
        "pending onboarding",
        "conflicting availability",
        "isolated synthetic state per demo cookie",
    )


def test_ai_responsibilities_and_data_boundaries():
    require(
        "assigned lesson plan is the knowledge base",
        "Watcher collects",
        "backend rules alone decide eligibility",
        "backend/data/",
        "browser memory",
        "Never send credential documents, real names, handoff text, hours or payroll data",
    )


def test_no_dead_controls_and_seeded_handoff():
    require(
        "working handler",
        "accessible label",
        "no placeholder controls, dead buttons or broken routes",
        "complete the seeded School Admin → post absence → match → eligible substitute accepts → open the lesson plan → follow the citation → submit handoff and hours → school review → audit",
        "desktop",
        "phone width",
    )


def test_server_side_role_separation_and_public_access():
    require(
        "server-side role checks",
        "school actions",
        "assigned-substitute actions",
        "/demo-admin",
        "/demo-user",
        "without signing in",
    )


def test_live_architecture_guardrails_remain():
    require(
        "models/gemini-3.8-live",
        "inputAudioTranscription:{}",
        "outputAudioTranscription:{}",
        "contextWindowCompression:{slidingWindow:{}}",
        "turnComplete:false",
        "serverContent.inputTranscription.text",
        "serverContent.outputTranscription.text",
        "one token and one socket",
    )
