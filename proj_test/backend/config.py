import os
from pathlib import Path

from dotenv import load_dotenv

BASE = Path(__file__).resolve().parent
load_dotenv(BASE / ".env", override=False)
DATA = Path(os.getenv("NOTELYZER_DATA", BASE / "data")).resolve()
FRONT = BASE.parent / "frontend"
SAMPLE = BASE / "sample"
LIMIT = int(os.getenv("MAX_UPLOAD_MB", "50")) * 1024 * 1024
MODEL = "models/gemini-3.8-live"
IDLE = 3600

