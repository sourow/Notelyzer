"""E2E smoke (Task 7): upload → mocked ask → SSE delta+done → second ask
proves the prior turn reaches the model through the in-memory history.

Hermetic: stream_completion is mocked (SKILL.md §4 — the LLM is never real in
tests); each run uploads a fresh document so controller history starts empty.
"""
import json

import pymupdf
from fastapi.testclient import TestClient

import app
from service import ai_service


def _pdf_bytes() -> bytes:
    doc = pymupdf.open()
    page = doc.new_page()
    page.insert_text((72, 90), "Bayes theorem: P(A|B) = P(B|A)P(A)/P(B).")
    page.insert_text((72, 110), "Page one of the demo document.")
    data = doc.tobytes()
    doc.close()
    return data


def test_e2e_upload_ask_history(monkeypatch):
    client = TestClient(app.app)

    # -- upload ------------------------------------------------------------
    r = client.post(
        "/api/documents/upload",
        files={"file": ("bayes.pdf", _pdf_bytes(), "application/pdf")},
    )
    assert r.status_code == 200, r.text
    payload = r.json()
    doc_id = payload["document_id"]
    assert payload["page_count"] == 1
    assert payload["pages"][0]["has_text"] is True

    # -- first ask with mocked provider ------------------------------------
    calls = []

    def fake_completion(messages, model):
        calls.append(list(messages))
        yield {"type": "delta", "text": "Bayes updates belief "}
        yield {"type": "delta", "text": "with evidence."}
        yield {"type": "done", "usage": {"input": 21, "output": 7}}

    monkeypatch.setattr(ai_service, "stream_completion", fake_completion)

    r1 = client.post(
        "/api/tutor/ask",
        json={"document_id": doc_id, "page": 1, "question": "What is this page about?"},
    )
    assert r1.status_code == 200, r1.text
    assert r1.headers["content-type"].startswith("text/event-stream")
    events = [
        json.loads(line[len("data: ") :])
        for line in r1.text.splitlines()
        if line.startswith("data: ")
    ]
    assert [e["type"] for e in events] == ["delta", "delta", "done"]
    assert events[0]["text"] == "Bayes updates belief "
    assert events[-1]["usage"] == {"input": 21, "output": 7}
    assert len(calls) == 1
    # page-anchored context was built for page 1
    assert calls[0][0]["role"] == "system"
    assert "[Page 1]" in calls[0][-1]["content"]

    # -- second ask proves history reaches the model -------------------------
    r2 = client.post(
        "/api/tutor/ask",
        json={"document_id": doc_id, "page": 1, "question": "Explain step 2 again."},
    )
    assert r2.status_code == 200, r2.text
    assert len(calls) == 2
    second_messages = calls[1]
    assert second_messages[0]["role"] == "system"
    assert any(
        m["role"] == "assistant" and "Bayes updates belief with evidence." in m["content"]
        for m in second_messages
    ), "prior assistant turn must reach the model via history"
    assert any(
        m["role"] == "user" and "What is this page about?" in m["content"]
        for m in second_messages
    ), "prior user turn must reach the model via history"
    # the fresh question is still the last user message
    assert second_messages[-1]["role"] == "user"
    assert second_messages[-1]["content"].endswith("Question: Explain step 2 again.")
