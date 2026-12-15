"""Copy a named term from a completed tutor answer using the laptop's Ollama."""
import asyncio
from functools import lru_cache
from importlib.util import module_from_spec, spec_from_file_location
from ipaddress import ip_address
from pathlib import Path
from threading import Lock
from urllib.parse import urlsplit

import httpx

from config import settings


_DEADLINE_SECONDS = 6.0
_inference_slot = Lock()


@lru_cache(maxsize=1)
def _corpus():
    # Uvicorn can start in backend/ with no repository root on sys.path.
    # Load the same stdlib-only prompt and Unicode rules used by the evaluator.
    path = Path(__file__).resolve().parents[2] / "training" / "corpus.py"
    spec = spec_from_file_location("notelyzer_training_corpus", path)
    if spec is None or spec.loader is None:
        raise ImportError("Term extraction formatter unavailable")
    module = module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _chat_url():
    base = settings.OLLAMA_BASE_URL.rstrip("/")
    parts = urlsplit(base)
    if parts.scheme not in {"http", "https"} or not parts.hostname:
        raise ValueError("Expected a loopback Ollama address")
    if parts.username is not None or parts.password is not None or parts.query or parts.fragment:
        raise ValueError("Expected an Ollama base URL")
    if parts.hostname != "localhost" and not ip_address(parts.hostname).is_loopback:
        raise ValueError("Ollama must be on loopback")
    return base + "/api/chat"


async def _completion(messages):
    payload = {
        "model": settings.OLLAMA_MODEL,
        "messages": messages,
        "stream": False,
        "options": {"temperature": 0, "seed": 42, "num_predict": 32},
    }
    async with httpx.AsyncClient(trust_env=False, timeout=_DEADLINE_SECONDS) as client:
        response = await client.post(_chat_url(), json=payload)
        response.raise_for_status()
        data = response.json()
    if not isinstance(data, dict) or data.get("done") is not True or data.get("done_reason") != "stop":
        return None
    message = data.get("message")
    if isinstance(message, dict) and message.get("role") == "assistant":
        return message.get("content")
    return None


async def extract_term(transcript: str) -> str | None:
    if not _inference_slot.acquire(blocking=False):
        return None
    try:
        corpus = _corpus()
        messages = corpus.messages({"transcript": transcript})
        excerpt = messages[1]["content"]
        if not excerpt.strip():
            return None
        term = await asyncio.wait_for(_completion(messages), timeout=_DEADLINE_SECONDS)
        return term if corpus.is_verbatim_term(term, excerpt) else None
    except (httpx.HTTPError, OSError, ValueError, ImportError, asyncio.TimeoutError):
        return None
    finally:
        _inference_slot.release()
