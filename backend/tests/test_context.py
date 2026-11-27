"""Tests for context_service.build_context (Task 3)."""
from __future__ import annotations

from service.context_service import build_context


SYSTEM = (
    "You are Notlyzer, a study tutor embedded in a document workspace. "
    "Answer ONLY from the provided document context and the student's question. "
    "Ground every claim in the context; if the context does not contain the "
    "answer, say so briefly. Use LaTeX for math, wrapped in $...$ (inline) or "
    "$$...$$ (display). Be concise - the student reads while you stream. "
    "Reply in English."
)


def _pages(n: int = 3) -> list[dict]:
    return [
        {"page": i + 1, "text": f"Page {i + 1} text", "has_text": True}
        for i in range(n)
    ]


def test_clamp_lower_edge():
    msgs = build_context(_pages(3), page=0, selection="", question="q", history=[])
    assert msgs[0]["role"] == "system"
    assert msgs[0]["content"] == SYSTEM
    user = msgs[-1]["content"]
    assert "[Page 1]" in user
    assert "[Page 0]" not in user


def test_window_includes_adjacent_pages():
    # Spec §8.1: current page plus one page before and after.
    msgs = build_context(_pages(3), page=2, selection="", question="q", history=[])
    user = msgs[-1]["content"]
    assert "[Page 1]" in user
    assert "[Page 2]" in user
    assert "[Page 3]" in user


def test_window_clamped_to_document_edges():
    msgs = build_context(_pages(3), page=1, selection="", question="q", history=[])
    user = msgs[-1]["content"]
    assert "[Page 1]" in user
    assert "[Page 2]" in user
    assert "[Page 3]" not in user


def test_clamp_upper_edge():
    msgs = build_context(_pages(3), page=99, selection="", question="q", history=[])
    user = msgs[-1]["content"]
    assert "[Page 3]" in user
    assert "[Page 99]" not in user


def test_selection_omitted_when_empty():
    msgs = build_context(_pages(3), page=1, selection="", question="q", history=[])
    user = msgs[-1]["content"]
    assert "Selected passage" not in user


def test_selection_included_when_non_empty():
    msgs = build_context(
        _pages(3), page=2, selection="chosen words", question="q", history=[]
    )
    user = msgs[-1]["content"]
    assert "[Selected passage]: chosen words" in user


def test_no_text_page_emits_hint():
    pages = [
        {"page": 1, "text": "", "has_text": False},
        {"page": 2, "text": "real text", "has_text": True},
    ]
    msgs = build_context(pages, page=1, selection="", question="q", history=[])
    user = msgs[-1]["content"]
    hint = "(no extractable text on this page - it may be scanned)"
    assert hint in user


def test_history_trimmed_to_six_turns():
    # 14 old messages (7 turns) + 1 new turn -> last 6 turns = 12 messages
    history = [
        {"role": "user", "content": f"old user {i}"} for i in range(14)
    ]
    msgs = build_context(_pages(3), page=1, selection="", question="new q", history=history)
    # system + history[-12:] + user => 1 + 12 + 1 = 14
    assert len(msgs) == 14
    assert msgs[1]["content"] == "old user 2"
    assert msgs[-2]["content"] == "old user 13"
    assert msgs[-1]["content"].endswith("Question: new q")


def test_page_window_includes_neighbors():
    # middle page: window = current page +/- 1, clamped
    msgs = build_context(_pages(5), page=3, selection="", question="q", history=[])
    user = msgs[-1]["content"]
    assert "[Page 2]" in user
    assert "[Page 3]" in user
    assert "[Page 4]" in user
    assert "[Page 1]" not in user
    assert "[Page 5]" not in user
