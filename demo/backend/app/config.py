"""Application configuration.

Every value is read from an environment variable with a sensible default, so
the same code runs locally and in the demo environment without changes.
Model IDs and the API key live only in the environment / .env file, never in
code.
"""
import os


def _env(name: str, default: str) -> str:
    """Return an env var's value, treating an empty string as unset."""
    return os.environ.get(name) or default


class Settings:
    """Notelyzer settings (Spec §3.2 fast-tier prices)."""

    OPENROUTER_API_KEY: str = _env("OPENROUTER_API_KEY", "")
    OPENROUTER_BASE_URL: str = _env("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")
    FAST_MODEL: str = _env("FAST_MODEL", "")
    FAST_MODEL_FALLBACK: str = _env("FAST_MODEL_FALLBACK", "")
    HISTORY_TURNS: int = int(_env("HISTORY_TURNS", "6"))
    MAX_UPLOAD_MB: int = int(_env("MAX_UPLOAD_MB", "50"))
    PRICE_IN_PER_M: float = float(_env("PRICE_IN_PER_M", "0.50"))
    PRICE_OUT_PER_M: float = float(_env("PRICE_OUT_PER_M", "3.00"))


settings = Settings()
