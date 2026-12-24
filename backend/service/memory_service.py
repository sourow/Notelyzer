"""Generate bounded 4-line study-session memory via loopback Ollama."""
from __future__ import annotations

import asyncio
from threading import Lock

import httpx

from config import settings
from service import term_helper

MEMORY_SYSTEM_PROMPT = (
    "You update concise study-session memory for a student reading a document with a tutor. "
    "Read the document title, optional prior memory, and recent Q&A turns. "
    "Output ONLY the four lines `Topics:`, `Struggles:`, `Resolved:`, and `Next:` "
    "(under 800 characters total). Keep only facts stated in the prior memory or turns—never "
    "invent page numbers, quotes, or formulas. Move resolved confusions from Struggles to "
    "Resolved. If the new turns contain no study content, output `NO_UPDATE`."
)

_REQUIRED_PREFIXES = ("Topics:", "Struggles:", "Resolved:", "Next:")
_memory_slot = Lock()


def format_messages(
    document_label: str,
    prior_summary: str | None,
    turns: list[dict],
) -> list[dict]:
    """Build deterministic system + user messages for the local summary model."""
    prior_block = prior_summary.strip() if prior_summary and prior_summary.strip() else "(none)"
    turn_lines = []
    for turn in turns:
        speaker = "Student" if turn["role"] == "user" else "Tutor"
        turn_lines.append(f"[Page {turn['page']}] {speaker}: {turn['text'].strip()}")
    user_content = (
        f"Document: {document_label}\n"
        f"Prior memory:\n{prior_block}\n\n"
        f"Recent turns:\n" + "\n".join(turn_lines)
    )
    return [
        {"role": "system", "content": MEMORY_SYSTEM_PROMPT},
        {"role": "user", "content": user_content},
    ]


def validate_memory_output(text: str | None, *, max_chars: int | None = None) -> str | None:
    """Accept exact NO_UPDATE or a strict 4-line summary within the char budget."""
    if not isinstance(text, str):
        return None
    cleaned = text.strip()
    if not cleaned:
        return None
    if cleaned == "NO_UPDATE":
        return "NO_UPDATE"
    limit = settings.MEMORY_MAX_CHARS if max_chars is None else max_chars
    lines = [line.strip() for line in cleaned.splitlines() if line.strip()]
    if len(lines) != len(_REQUIRED_PREFIXES):
        return None
    for line, prefix in zip(lines, _REQUIRED_PREFIXES):
        if not line.startswith(prefix):
            return None
        if not line[len(prefix):].strip():
            return None
    normalized = "\n".join(lines)
    if len(normalized) > limit:
        return None
    return normalized


async def _completion(messages: list[dict]) -> str | None:
    payload = {
        "model": settings.OLLAMA_MODEL,
        "messages": messages,
        "stream": False,
        "options": {"temperature": 0, "seed": 42, "num_predict": 220},
    }
    async with httpx.AsyncClient(
        trust_env=False, timeout=settings.MEMORY_TIMEOUT_SECONDS
    ) as client:
        response = await client.post(term_helper._chat_url(), json=payload)
        response.raise_for_status()
        data = response.json()
    if not isinstance(data, dict) or data.get("done") is not True or data.get("done_reason") != "stop":
        return None
    message = data.get("message")
    if isinstance(message, dict) and message.get("role") == "assistant":
        return message.get("content")
    return None


async def summarize(
    document_label: str,
    prior_summary: str | None,
    turns: list[dict],
) -> str | None:
    """Return a validated 4-line summary, 'NO_UPDATE', or None on busy/timeout/invalid."""
    if not turns or not _memory_slot.acquire(blocking=False):
        return None
    try:
        messages = format_messages(document_label, prior_summary, turns)
        raw = await asyncio.wait_for(
            _completion(messages), timeout=settings.MEMORY_TIMEOUT_SECONDS
        )
        return validate_memory_output(raw)
    except (httpx.HTTPError, OSError, ValueError, asyncio.TimeoutError):
        return None
    finally:
        _memory_slot.release()
