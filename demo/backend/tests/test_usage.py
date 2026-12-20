"""Tests for usage_logger and GET /api/usage (Task 3)."""
from __future__ import annotations

import json
from pathlib import Path

from fastapi.testclient import TestClient

import app
from service import usage_logger


def _append_rows(tmp_path, monkeypatch):
    rows = [
        {"model": "m1", "input_tokens": 100, "output_tokens": 50, "cost_usd": 0.05},
        {"model": "m2", "input_tokens": None, "output_tokens": None, "cost_usd": None},
        {"model": "m3", "input_tokens": 200, "output_tokens": 100, "cost_usd": 0.10},
    ]
    for row in rows:
        usage_logger.append(row)
    return rows


def test_usage_endpoint_sums(monkeypatch, tmp_path):
    usage_file = tmp_path / "usage.jsonl"
    monkeypatch.setattr(usage_logger, "USAGE_FILE", usage_file)

    _append_rows(tmp_path, monkeypatch)

    client = TestClient(app.app)
    r = client.get("/api/usage")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["requests"] == 3
    assert body["total_input_tokens"] == 300
    assert body["total_output_tokens"] == 150
    assert abs(body["estimated_cost_usd"] - 0.15) < 1e-9


def test_none_usage_cost_is_none(monkeypatch, tmp_path):
    usage_file = tmp_path / "usage_none.jsonl"
    monkeypatch.setattr(usage_logger, "USAGE_FILE", usage_file)
    usage_logger.append({"model": "m", "input_tokens": None, "output_tokens": None, "cost_usd": None})

    client = TestClient(app.app)
    r = client.get("/api/usage")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["requests"] == 1
    assert body["total_input_tokens"] == 0
    assert body["total_output_tokens"] == 0
    assert body["estimated_cost_usd"] is None
