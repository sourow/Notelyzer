"""Account-scoped HTTP tutor usage and estimated cost in SQLite."""
import time

from config import settings
from service import document_repository


def append(usage: dict, *, user_id: str) -> None:
    """Record one request, leaving unknown token counts and costs unset."""
    row = {
        "ts": usage.get("ts") or time.time(),
        "model": usage.get("model"),
        "input_tokens": usage.get("input_tokens"),
        "output_tokens": usage.get("output_tokens"),
        "cost_usd": usage.get("cost_usd"),
    }
    # Recompute cost when tokens are present but cost was not supplied.
    if row["cost_usd"] is None and row["input_tokens"] is not None and row["output_tokens"] is not None:
        row["cost_usd"] = (
            row["input_tokens"] / 1e6 * settings.PRICE_IN_PER_M
            + row["output_tokens"] / 1e6 * settings.PRICE_OUT_PER_M
        )
    document_repository.record_usage(row, user_id=user_id)


def summarize(*, user_id: str) -> dict:
    """Summarize usage rows for the authenticated user."""
    return document_repository.usage_summary(user_id=user_id)
