"""Bounded lexical lookup over the exact text extracted at upload time."""
import math
import re
import time
import unicodedata
from collections import Counter

from models.passage import Passage, PassageRequest, PassageResult
from service.document_service import DocumentError, load_document

MAX_BYTES = 2 * 1024 * 1024
MAX_PAGES = 200
LOOKUP_SECONDS = 4.0
_WINDOW = 320
_OVERLAP = 40
_STOP = frozenset(
    "a an and are as at be by did do does for from how i in is it me my of on or "
    "page please so that the their them there these this to was we what where which "
    "with would you learn".split()
)


class InvalidAnchor(ValueError):
    """The request refers to a page outside this document."""


def _words(text: str) -> list[str]:
    return re.findall(r"\w+", unicodedata.normalize("NFKC", text).casefold())


def _continues_word(char: str) -> bool:
    # An attached combining mark can change the NFKC spelling of a word.
    return any(c.isalnum() or c == "_" or unicodedata.category(c).startswith("M")
               for c in unicodedata.normalize("NFKC", char).casefold())


def _span_words(text: str, start: int, end: int) -> list[str]:
    """Exclude fragments at the window edges while retaining the original quote offsets."""
    if start and _continues_word(text[start - 1]):
        while start < end and _continues_word(text[start]):
            start += 1
    if end < len(text) and _continues_word(text[end]):
        while start < end and _continues_word(text[end - 1]):
            end -= 1
    return _words(text[start:end])


def _spans(text: str):
    """Prefer sentence/paragraph boundaries; overlap only splits within long passages."""
    start = 0
    while start < len(text):
        end = min(start + _WINDOW, len(text))
        next_start = end
        if end < len(text):
            breaks = list(re.finditer(r"(?<=[.!?])\s+|\n[ \t]*\n", text[start:end]))
            if breaks:
                end = start + breaks[-1].start()
                next_start = start + breaks[-1].end()
            else:
                next_start = end - _OVERLAP
        piece = text[start:end]
        if piece.strip():
            yield start + len(piece) - len(piece.lstrip()), start + len(piece.rstrip())
        start = next_start


def _page_texts(document: dict) -> list[str]:
    if not isinstance(document, dict):
        raise DocumentError("Invalid extracted document")
    pages = document.get("pages")
    count = document.get("page_count")
    if not isinstance(pages, list) or type(count) is not int or not 1 <= count <= MAX_PAGES or count != len(pages):
        raise DocumentError("Unsupported page count")
    texts = []
    for number, page in enumerate(pages, 1):
        if (not isinstance(page, dict) or type(page.get("page")) is not int
                or page["page"] != number or not isinstance(page.get("text"), str)):
            raise DocumentError("Invalid extracted page")
        texts.append(page["text"])
    return texts


def _check_deadline(deadline: float):
    if time.monotonic() >= deadline:
        raise TimeoutError


def find_passages(document_id: str, request: PassageRequest, deadline: float, *, user_id: str) -> PassageResult:
    _check_deadline(deadline)
    texts = _page_texts(load_document(document_id, max_bytes=MAX_BYTES, user_id=user_id))
    _check_deadline(deadline)
    if request.anchor_page > len(texts):
        raise InvalidAnchor
    end_page = request.anchor_page - 1 if request.scope == "earlier_pages" else len(texts)
    if end_page == 0:
        return PassageResult(status="no_match")
    if not any(text.strip() for text in texts[:end_page]):
        return PassageResult(status="no_text")

    terms = set(_words(request.query)) - _STOP
    hints = set(_words(request.term_hint or "")) - _STOP - terms
    phrases = []
    for phrase in re.findall(r'["“]([^"”]+)["”]', request.query):
        words = _words(phrase)
        if words:
            phrases.append(" " + " ".join(words) + " ")
    frequencies = Counter()
    for text in texts:
        _check_deadline(deadline)
        frequencies.update((terms | hints).intersection(_words(text)))
    weights = {word: 1 + math.log((1 + len(texts)) / (1 + count))
               for word, count in frequencies.items()}

    hits = []
    for number, text in enumerate(texts[:end_page], 1):
        for start, end in _spans(text):
            _check_deadline(deadline)
            words = _span_words(text, start, end)
            phrase_text = " " + " ".join(words) + " "
            phrase_match = any(phrase in phrase_text for phrase in phrases)
            query_score = sum(weights[word] for word in sorted(terms.intersection(words)))
            hint_score = len(hints.intersection(words))
            if phrase_match or query_score or hint_score:
                hits.append((-phrase_match, -query_score, -hint_score, number, start, end))

    selected: list[Passage] = []
    for _, _, _, page, start, end in sorted(hits):
        _check_deadline(deadline)
        if any(p.page == page and start < p.end and p.start < end for p in selected):
            continue
        selected.append(Passage(page=page, start=start, end=end, quote=texts[page - 1][start:end]))
        if len(selected) == 2:
            break
    return PassageResult(status="found" if selected else "no_match", passages=selected)
