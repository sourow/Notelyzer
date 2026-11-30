"""Opt-in Gemini auth-token smoke test.

This checks token issuance only. It does not prove audible Live conversation,
the Master Prompt's buildability, or a generated website's behavior.
"""

from datetime import datetime, timedelta, timezone
import json
import os
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

import pytest


RUN_LIVE = os.environ.get("RUN_LIVE_PROVIDER_TESTS") == "1"
API_KEY = os.environ.get("GEMINI_API_KEY", "")
pytestmark = pytest.mark.skipif(
    not RUN_LIVE or not API_KEY.strip(),
    reason="set RUN_LIVE_PROVIDER_TESTS=1 and a replacement GEMINI_API_KEY to run",
)


def test_gemini_auth_token_smoke():
    model = os.environ.get("GEMINI_LIVE_MODEL", "models/gemini-3.8-live").strip()
    if not model.startswith("models/"):
        model = f"models/{model}"

    now = datetime.now(timezone.utc)
    payload = {
        "uses": 1,
        "expireTime": (now + timedelta(minutes=30)).isoformat(),
        "newSessionExpireTime": (now + timedelta(minutes=1)).isoformat(),
        "bidiGenerateContentSetup": {
            "model": model,
            "generationConfig": {"responseModalities": ["AUDIO"]},
            "outputAudioTranscription": {},
            "contextWindowCompression": {"slidingWindow": {}},
            "systemInstruction": {
                "parts": [{"text": "You are Notelyzer. Explain from the quoted evidence."}]
            },
        },
    }
    request = Request(
        "https://generativelanguage.googleapis.com/v1beta/auth_tokens",
        data=json.dumps(payload).encode("utf-8"),
        headers={
            "Content-Type": "application/json",
            "x-goog-api-key": API_KEY,
        },
        method="POST",
    )

    try:
        with urlopen(request, timeout=20) as response:
            if response.status != 200:
                raise AssertionError(
                    f"Gemini auth-token issuance returned HTTP {response.status}"
                )
            result = json.load(response)
    except HTTPError as exc:
        raise AssertionError(
            f"Gemini auth-token issuance failed with HTTP {exc.code}"
        ) from None
    except (URLError, TimeoutError, json.JSONDecodeError) as exc:
        raise AssertionError(
            f"Gemini auth-token issuance failed safely: {type(exc).__name__}"
        ) from None

    token = result.get("name")
    if not isinstance(token, str) or not token.startswith("auth_tokens/"):
        raise AssertionError("Gemini response did not contain a valid auth_tokens/ name")
