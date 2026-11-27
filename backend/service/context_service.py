"""Context assembly for the tutor ask route (Task 3)."""
from __future__ import annotations

SYSTEM_PROMPT = (
    "You are Notlyzer, a study tutor embedded in a document workspace. "
    "Answer ONLY from the provided document context and the student's question. "
    "Ground every claim in the context; if the context does not contain the "
    "answer, say so briefly. Use LaTeX for math, wrapped in $...$ (inline) or "
    "$$...$$ (display). Be concise - the student reads while you stream. "
    "Reply in English."
)

NO_TEXT_HINT = "(no extractable text on this page - it may be scanned)"


def _clamp(page: int, page_count: int) -> int:
    return max(1, min(page, page_count))


def build_context(
    pages: list[dict],
    page: int,
    selection: str,
    question: str,
    history: list[dict],
) -> list[dict]:
    """Build OpenAI-style messages: [system] + history[-6:] + [user].

    Page window is clamped to [1, page_count]. Empty selection is omitted.
    Pages with no text emit the no-extractable-text hint.
    """
    page_count = len(pages)
    p = _clamp(page, page_count)
    window = pages[max(0, p - 2) : min(len(pages), p + 1)]

    filename = pages[0].get("filename", "document") if pages else "document"
    blocks = [f"Document: {filename} - Page {p} of {page_count}"]
    for pg in window:
        text = pg.get("text", "")
        if text.strip():
            blocks.append(f"[Page {pg['page']}]\n{text}")
        else:
            blocks.append(f"[Page {pg['page']}]\n{NO_TEXT_HINT}")
    if selection:
        blocks.append(f"[Selected passage]: {selection}")
    blocks.append(f"Question: {question}")

    user_content = "\n\n".join(blocks)
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    messages.extend(history[-12:])  # HISTORY_TURNS=6 -> last 6 turns = 12 messages
    messages.append({"role": "user", "content": user_content})
    return messages
