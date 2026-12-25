"""Unit tests for loopback Ollama conversation-memory summarization."""
import asyncio
import json

import httpx
import pytest

from service import memory_service, term_helper

VALID_SUMMARY = (
    "Topics: Distributive property (page 6)\n"
    "Struggles: None\n"
    "Resolved: 3(x + 2) = 3x + 6\n"
    "Next: Practice factoring"
)


def _ollama_reply(content, reason="stop"):
    return {
        "done": True,
        "done_reason": reason,
        "message": {"role": "assistant", "content": content},
    }


def test_validate_memory_output_enforces_four_lines_noop_and_length():
    assert memory_service.validate_memory_output(VALID_SUMMARY) == VALID_SUMMARY
    assert memory_service.validate_memory_output("  NO_UPDATE \n") == "NO_UPDATE"
    assert memory_service.validate_memory_output("") is None
    assert memory_service.validate_memory_output("Topics: A\nStruggles: B\nResolved: C") is None
    assert memory_service.validate_memory_output(
        "Topics: A\nStruggles: \nResolved: C\nNext: D"
    ) is None
    assert memory_service.validate_memory_output(
        "Wrong: A\nStruggles: B\nResolved: C\nNext: D"
    ) is None
    too_long = (
        "Topics: " + "a" * 800 + "\n"
        "Struggles: None\nResolved: None\nNext: None"
    )
    assert memory_service.validate_memory_output(too_long, max_chars=800) is None


def test_validate_memory_output_merges_duplicate_headings_and_strips_markdown():
    # Exact pattern emitted by Round 4 on multi-page 5-chat FET batches.
    five_line_dup = (
        "Topics: AC load line (page 1), Rgs (page 4)\n"
        "Struggles: None\n"
        "Resolved: The AC load line draws the DC load line from the equation\n"
        "Resolved: Rgs is the very high leakage resistance at the gate-source junction\n"
        "Next: None"
    )
    assert memory_service.validate_memory_output(five_line_dup) == (
        "Topics: AC load line (page 1), Rgs (page 4)\n"
        "Struggles: None\n"
        "Resolved: The AC load line draws the DC load line from the equation; "
        "Rgs is the very high leakage resistance at the gate-source junction\n"
        "Next: None"
    )

    markdown_styled = (
        "- **Topics:** Osmosis (page 3)\n"
        "- **Struggles:** None\n"
        "- **Struggles:** Solute direction\n"
        "- **Resolved:** Water moves toward higher solute concentration\n"
        "- **Next:** None"
    )
    assert memory_service.validate_memory_output(markdown_styled) == (
        "Topics: Osmosis (page 3)\n"
        "Struggles: Solute direction\n"
        "Resolved: Water moves toward higher solute concentration\n"
        "Next: None"
    )


def test_summarize_calls_loopback_ollama_with_exact_prompt(monkeypatch):
    monkeypatch.setattr(term_helper.settings, "OLLAMA_BASE_URL", "http://127.0.0.1:11434")
    monkeypatch.setattr(memory_service.settings, "OLLAMA_MODEL", "study-evidence:latest")
    requests = []

    def respond(request):
        requests.append(request)
        return httpx.Response(200, json=_ollama_reply(VALID_SUMMARY))

    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        memory_service.httpx,
        "AsyncClient",
        lambda **kwargs: real_client(**kwargs, transport=httpx.MockTransport(respond)),
    )

    result = asyncio.run(
        memory_service.summarize(
            "algebra.pdf (12 pages)",
            None,
            [
                {"role": "user", "page": 6, "text": "Why is 3(x+2)=3x+2 wrong?"},
                {"role": "assistant", "page": 6, "text": "Multiply 3 by both x and 2 to get 3x+6."},
            ],
        )
    )
    assert result == VALID_SUMMARY
    assert len(requests) == 1
    assert str(requests[0].url) == "http://127.0.0.1:11434/api/chat"
    body = json.loads(requests[0].content)
    assert body["model"] == "study-evidence:latest"
    assert body["stream"] is False
    assert body["options"]["temperature"] == 0
    assert body["options"]["seed"] == 42
    assert body["messages"][0]["content"] == memory_service.MEMORY_SYSTEM_PROMPT
    assert "Document: algebra.pdf (12 pages)" in body["messages"][1]["content"]
    assert "[Page 6] Student:" in body["messages"][1]["content"]


def test_summarize_rejects_non_loopback_and_unusable_replies(monkeypatch):
    monkeypatch.setattr(term_helper.settings, "OLLAMA_BASE_URL", "https://remote.example")
    result = asyncio.run(
        memory_service.summarize(
            "algebra.pdf (12 pages)",
            None,
            [{"role": "user", "page": 1, "text": "Hello"}],
        )
    )
    assert result is None

    monkeypatch.setattr(term_helper.settings, "OLLAMA_BASE_URL", "http://127.0.0.1:11434")
    real_client = httpx.AsyncClient
    monkeypatch.setattr(
        memory_service.httpx,
        "AsyncClient",
        lambda **kwargs: real_client(
            **kwargs,
            transport=httpx.MockTransport(
                lambda _req: httpx.Response(200, json=_ollama_reply(VALID_SUMMARY, reason="length"))
            ),
        ),
    )
    assert (
        asyncio.run(
            memory_service.summarize(
                "algebra.pdf (12 pages)",
                None,
                [{"role": "user", "page": 1, "text": "Explain"}],
            )
        )
        is None
    )


def test_busy_slot_skips_and_timeout_releases_slot(monkeypatch):
    async def scenario():
        started = asyncio.Event()
        cancelled = asyncio.Event()

        async def slow(messages):
            started.set()
            try:
                await asyncio.Event().wait()
            finally:
                cancelled.set()

        monkeypatch.setattr(memory_service, "_completion", slow)
        monkeypatch.setattr(memory_service.settings, "MEMORY_TIMEOUT_SECONDS", 0.1)
        turns = [{"role": "user", "page": 1, "text": "Explain"}]
        first = asyncio.create_task(memory_service.summarize("doc.pdf (2 pages)", None, turns))
        await asyncio.wait_for(started.wait(), timeout=1)
        assert await memory_service.summarize("doc.pdf (2 pages)", None, turns) is None
        assert await asyncio.wait_for(first, timeout=1) is None
        assert cancelled.is_set()

        async def fast(messages):
            return VALID_SUMMARY

        monkeypatch.setattr(memory_service, "_completion", fast)
        assert await memory_service.summarize("doc.pdf (2 pages)", None, turns) == VALID_SUMMARY

    asyncio.run(scenario())
