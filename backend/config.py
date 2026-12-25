"""Server configuration. Process settings override backend/.env."""
import os
from pathlib import Path


def load_env_file(path: str | Path) -> None:
    """Minimal .env loader (stdlib only).

    Settings loads ``backend/.env`` at import. KEY=VALUE and
    ``#`` comment lines; values may be single/double quoted. Existing
    environment variables always win over the file.
    """
    env_path = Path(path)
    if not env_path.is_file():
        return
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


_BACKEND_ROOT = Path(__file__).resolve().parent
load_env_file(_BACKEND_ROOT / ".env")


def _env(name: str, default: str) -> str:
    """Return an env var's value, treating an empty string as unset."""
    return os.environ.get(name) or default


class Settings:
    """Notelyzer settings, including optional HTTP tutor cost estimates."""

    OPENROUTER_API_KEY: str = _env("OPENROUTER_API_KEY", "")
    OPENROUTER_BASE_URL: str = _env("OPENROUTER_BASE_URL", "https://openrouter.ai/api/v1")
    FAST_MODEL: str = _env("FAST_MODEL", "")
    FAST_MODEL_FALLBACK: str = _env("FAST_MODEL_FALLBACK", "")
    STT_MODEL: str = _env("STT_MODEL", "")
    TTS_MODEL: str = _env("TTS_MODEL", "")
    TTS_VOICE: str = _env("TTS_VOICE", "")
    VISION_MODEL: str = _env("VISION_MODEL", "")
    # Voice TTS provider: "openrouter" (default) or "gemini" (Google origin
    # source, gemini-3.8 TTS with its own GEMINI_API_KEY).
    TTS_PROVIDER: str = _env("TTS_PROVIDER", "openrouter")
    GEMINI_API_KEY: str = _env("GEMINI_API_KEY", "")
    GEMINI_TTS_MODEL: str = _env("GEMINI_TTS_MODEL", "gemini-3.8-flash-lite-tts")
    GEMINI_TTS_VOICE: str = _env("GEMINI_TTS_VOICE", "Kore")
    WHITEBOARD_MODEL: str = _env("WHITEBOARD_MODEL", "models/gemini-3-flash-preview")
    WHITEBOARD_IMAGE_MODEL: str = _env("WHITEBOARD_IMAGE_MODEL", "")
    WHITEBOARD_TIMEOUT_SECONDS: float = float(_env("WHITEBOARD_TIMEOUT_SECONDS", "45.0"))
    LOCAL_EVIDENCE_ENABLED: bool = _env("LOCAL_EVIDENCE_ENABLED", "0").lower() in {"1", "true"}
    LOCAL_TERM_HELPER_ENABLED: bool = _env("LOCAL_TERM_HELPER_ENABLED", "0").lower() in {"1", "true"}
    LOCAL_MEMORY_ENABLED: bool = _env("LOCAL_MEMORY_ENABLED", "0").lower() in {"1", "true"}
    MEMORY_UPDATE_EVERY_TURNS: int = int(_env("MEMORY_UPDATE_EVERY_TURNS", "5"))
    MEMORY_MAX_CHARS: int = int(_env("MEMORY_MAX_CHARS", "800"))
    MEMORY_TIMEOUT_SECONDS: float = float(_env("MEMORY_TIMEOUT_SECONDS", "30.0"))
    OLLAMA_BASE_URL: str = _env("OLLAMA_BASE_URL", "http://127.0.0.1:11434")
    OLLAMA_MODEL: str = _env("OLLAMA_MODEL", "study-evidence:latest")
    DATABASE_PATH: str = _env("DATABASE_PATH", str(_BACKEND_ROOT / "data" / "notelyzer.db"))
    DB_CHUNK_SIZE_BYTES: int = int(_env("DB_CHUNK_SIZE_BYTES", "1048576"))
    DB_BUSY_TIMEOUT_MS: int = int(_env("DB_BUSY_TIMEOUT_MS", "5000"))
    HISTORY_TURNS: int = int(_env("HISTORY_TURNS", "6"))
    MAX_UPLOAD_MB: int = int(_env("MAX_UPLOAD_MB", "50"))
    PRICE_IN_PER_M: float = float(_env("PRICE_IN_PER_M", "0.50"))
    PRICE_OUT_PER_M: float = float(_env("PRICE_OUT_PER_M", "3.00"))
    DOCS_ADMIN_EMAIL: str = _env("DOCS_ADMIN_EMAIL", "")
    DOCS_ENABLED_DEFAULT: bool = _env("DOCS_ENABLED_DEFAULT", "1").lower() in {"1", "true"}


settings = Settings()
