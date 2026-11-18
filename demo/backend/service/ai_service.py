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

    Same event shapes as stream_completion. Each attempt is buffered; if an
    attempt fails mid-stream its partial deltas are discarded so only the
    successful attempt's text is emitted (no duplicated prefix, clean history).
    Raises if both attempts fail.
    """
    last_error: Exception | None = None
    for model in (settings.FAST_MODEL, settings.FAST_MODEL_FALLBACK):
        buffer: list[dict] = []
        try:
            for event in stream_completion(messages, model):
                buffer.append(event)
            yield from buffer
            return
        except openai.APIError as exc:  # provider error -> try fallback
            last_error = exc
            buffer.clear()
    if last_error is not None:
        raise last_error
    raise RuntimeError("stream_with_fallback: no models configured")
