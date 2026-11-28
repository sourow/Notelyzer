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


def append(usage: dict) -> None:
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
    with USAGE_FILE.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(row, ensure_ascii=False) + "\n")


def summarize() -> dict:
    """Summarize the jsonl log for GET /api/usage."""
    requests = 0
    total_input = 0
    total_output = 0
    total_cost: Optional[float] = 0.0
    any_cost = False

    if USAGE_FILE.is_file():
        with USAGE_FILE.open("r", encoding="utf-8") as fh:
            for line in fh:
                line = line.strip()
                if not line:
                    continue
                row = json.loads(line)
                requests += 1
                inp = row.get("input_tokens")
                out = row.get("output_tokens")
                if isinstance(inp, (int, float)):
                    total_input += inp
                if isinstance(out, (int, float)):
                    total_output += out
                cost = row.get("cost_usd")
                if isinstance(cost, (int, float)):
                    total_cost += cost
                    any_cost = True

    estimated_cost = total_cost if any_cost else None
    return {
        "requests": requests,
        "total_input_tokens": int(total_input),
        "total_output_tokens": int(total_output),
        "estimated_cost_usd": estimated_cost,
    }
