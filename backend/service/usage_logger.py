"""Usage logger: append jsonl rows + summarize for GET /api/usage (Task 3)."""
from __future__ import annotations

import json
import os
import time
from pathlib import Path
from typing import Optional

from config import settings

BACKEND_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = BACKEND_ROOT / "data"
USAGE_FILE = DATA_DIR / "usage.jsonl"


def append(usage: dict, *, user_id: str) -> None:
    """Append a single usage row to the jsonl log.

    Row shape: ``{ts, model, input_tokens, output_tokens, cost_usd}``.
    ``None`` tokens -> cost ``None``.
    """
    DATA_DIR.mkdir(parents=True, exist_ok=True)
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
    from service import document_repository

    document_repository.record_usage(row, user_id=user_id)


def summarize(*, user_id: str) -> dict:
    """Summarize usage rows for the authenticated user."""
    from service import document_repository

    return document_repository.usage_summary(user_id=user_id)
