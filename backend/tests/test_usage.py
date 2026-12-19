"""Account-scoped usage logging and GET /api/usage."""
import pytest
from fastapi.testclient import TestClient

from app import app
from config import settings
from service import usage_logger


def test_usage_endpoint_sums(authenticated_user_id, monkeypatch):
    monkeypatch.setattr(settings, "PRICE_IN_PER_M", 250)
    monkeypatch.setattr(settings, "PRICE_OUT_PER_M", 500)
    rows = [
        {"model": "m1", "input_tokens": 100, "output_tokens": 50, "cost_usd": 0.05},
        {"model": "m2", "input_tokens": None, "output_tokens": None, "cost_usd": None},
        {"model": "m3", "input_tokens": 200, "output_tokens": 100},
    ]
    for row in rows:
        usage_logger.append(row, user_id=authenticated_user_id)
    usage_logger.append(rows[0], user_id="another-user")

    client = TestClient(app)
    r = client.get("/api/usage")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["requests"] == 3
    assert body["total_input_tokens"] == 300
    assert body["total_output_tokens"] == 150
    assert body["estimated_cost_usd"] == pytest.approx(0.15)


def test_none_usage_cost_is_none(authenticated_user_id):
    usage_logger.append(
        {"model": "m", "input_tokens": None, "output_tokens": None, "cost_usd": None},
        user_id=authenticated_user_id,
    )

    client = TestClient(app)
    r = client.get("/api/usage")
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["requests"] == 1
    assert body["total_input_tokens"] == 0
    assert body["total_output_tokens"] == 0
    assert body["estimated_cost_usd"] is None
