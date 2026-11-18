"""AI streaming service with fast-model fallback (Task 3)."""
from __future__ import annotations

from typing import Iterator

import openai

from config import settings

_client: openai.OpenAI | None = None


def _get_client() -> openai.OpenAI:
    """Build the OpenAI (OpenRouter) client lazily, once."""
    global _client
    if _client is None:
        _client = openai.OpenAI(
            base_url=settings.OPENROUTER_BASE_URL,
            api_key=settings.OPENROUTER_API_KEY,
        )
    return _client


def stream_completion(messages: list[dict], model: str) -> Iterator[dict]:
    """One model attempt.

    Yields ``{"type": "delta", "text": str}`` chunks, then a final
    ``{"type": "done", "usage": {"input": int|None, "output": int|None}}``.
    Raises on provider error.
    """
    client = _get_client()
    stream = client.chat.completions.create(
        model=model,
        messages=messages,
        stream=True,
        extra_body={
            "usage": {"include": True},
            "reasoning": {"effort": "low"},
        },
    )
    input_tokens: int | None = None
    output_tokens: int | None = None
    for chunk in stream:
        if getattr(chunk, "usage", None) is not None:
            input_tokens = chunk.usage.prompt_tokens
            output_tokens = chunk.usage.completion_tokens
        if not chunk.choices:
            continue
        delta = chunk.choices[0].delta
        text = getattr(delta, "content", None) or ""
        if text:
            yield {"type": "delta", "text": text}
    yield {"type": "done", "usage": {"input": input_tokens, "output": output_tokens}}


def stream_with_fallback(messages: list[dict]) -> Iterator[dict]:
    """Try FAST_MODEL; on provider error retry once with FAST_MODEL_FALLBACK.

    Deltas are yielded LIVE as they arrive (no buffering). The fallback is
    used ONLY if the primary raises openai.APIError before its first delta was
    yielded — a clean handoff with no duplicated prefix. If the primary fails
    after one or more deltas were yielded, the error propagates unchanged
    (the controller turns it into the SSE error event; the client keeps the
    partial text). Non-APIError errors always propagate. Raises if every
    attempted model fails.
    """
    for model in (settings.FAST_MODEL, settings.FAST_MODEL_FALLBACK):
        yielded_any = False
        try:
            for event in stream_completion(messages, model):
                yielded_any = True
                yield event
            return  # attempt succeeded
        except openai.APIError:
            if yielded_any:
                # Mid-stream failure: no retry, no duplicated prefix.
                raise
            # Failed before the first delta: try the fallback model once.
            if model == settings.FAST_MODEL:
                continue
            raise
    raise RuntimeError("stream_with_fallback: no models configured")
