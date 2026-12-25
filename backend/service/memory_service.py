"""Generate bounded 4-line study-session memory via loopback Ollama."""
from __future__ import annotations

import asyncio
import logging
import re
from threading import Lock

import httpx

from config import settings
from service import term_helper

logger = logging.getLogger(__name__)

MEMORY_SYSTEM_PROMPT = (
    "You update concise study-session memory for a student reading a document with a tutor. "
    "Read the document title, optional prior memory, and recent Q&A turns. "
    "Output ONLY the four lines `Topics:`, `Struggles:`, `Resolved:`, and `Next:` "
    "(under 800 characters total). Keep only facts stated in the prior memory or turns—never "
    "invent page numbers, quotes, or formulas. Move resolved confusions from Struggles to "
    "Resolved. If the new turns contain no study content, output `NO_UPDATE`."
)

_CANONICAL_HEADINGS = ("Topics", "Struggles", "Resolved", "Next")
_HEADING_MAP = {name.lower(): name for name in _CANONICAL_HEADINGS}
_HEADING_LINE = re.compile(
    r"^(?:[-*•]\s+)?(?:\*\*([A-Za-z]+):\*\*|\*\*([A-Za-z]+)\*\*\s*:|([A-Za-z]+)\s*:)\s*(.*)$"
)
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


def _merge_bucket(heading: str, values: list[str]) -> str:
    non_empty = [v for v in values if v.lower() != "none"]
    chosen = non_empty if non_empty else ["None"]
    deduped: list[str] = []
    seen: set[str] = set()
    for item in chosen:
        key = item.lower()
        if key not in seen:
            seen.add(key)
            deduped.append(item)
    sep = ", " if heading == "Topics" else "; "
    return sep.join(deduped)


def validate_memory_output(text: str | None, *, max_chars: int | None = None) -> str | None:
    """Accept exact NO_UPDATE or a canonical 4-line summary within the char budget.

    Merges repeated valid headings (e.g. two Resolved: lines emitted on multi-page
    5-chat batches) while strictly rejecting missing sections, empty values,
    unknown headings, arbitrary prose, or outputs exceeding max_chars.
    """
    if not isinstance(text, str):
        return None
    cleaned = text.strip()
    if not cleaned:
        return None
    if cleaned == "NO_UPDATE":
        return "NO_UPDATE"
    limit = settings.MEMORY_MAX_CHARS if max_chars is None else max_chars
    lines = [line.strip() for line in cleaned.splitlines() if line.strip()]
    buckets: dict[str, list[str]] = {name: [] for name in _CANONICAL_HEADINGS}
    for line in lines:
        match = _HEADING_LINE.match(line)
        if not match:
            return None
        raw_heading = match.group(1) or match.group(2) or match.group(3)
        canonical = _HEADING_MAP.get(raw_heading.lower())
        if canonical is None:
            return None
        value = match.group(4).strip()
        if not value:
            return None
        buckets[canonical].append(value)

    if any(not buckets[name] for name in _CANONICAL_HEADINGS):
        return None

    normalized = "\n".join(
        f"{name}: {_merge_bucket(name, buckets[name])}"
        for name in _CANONICAL_HEADINGS
    )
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
        logger.warning(
            "Study memory skipped: incomplete Ollama response (done=%r, done_reason=%r)",
            data.get("done") if isinstance(data, dict) else None,
            data.get("done_reason") if isinstance(data, dict) else None,
        )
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
    if not turns:
        return None
    if not _memory_slot.acquire(blocking=False):
        logger.warning("Study memory skipped: another summarization is already running")
        return None
    try:
        messages = format_messages(document_label, prior_summary, turns)
        raw = await asyncio.wait_for(
            _completion(messages), timeout=settings.MEMORY_TIMEOUT_SECONDS
        )
        validated = validate_memory_output(raw)
        if validated is None and raw is not None:
            preview = " ".join(str(raw).split())[:180]
            logger.warning(
                "Study memory rejected by validator (%d lines, %d chars): %r",
                len([l for l in str(raw).splitlines() if l.strip()]),
                len(str(raw)),
                preview,
            )
        return validated
    except asyncio.TimeoutError:
        logger.warning(
            "Study memory timed out after %.1fs calling Ollama (%s)",
            settings.MEMORY_TIMEOUT_SECONDS,
            settings.OLLAMA_MODEL,
        )
        return None
    except (httpx.HTTPError, OSError, ValueError) as exc:
        logger.warning("Study memory failed calling Ollama: %s", exc)
        return None
    finally:
        _memory_slot.release()
