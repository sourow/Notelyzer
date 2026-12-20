from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from controller.documents_controller import router as documents_router
from controller.tutor_controller import router as tutor_router
from controller.voice_controller import router as voice_router

app = FastAPI(title="Notelyzer")

# Open CORS for local dev (vanilla-JS frontend served on another port).
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(documents_router)
app.include_router(tutor_router)
app.include_router(voice_router)


@app.get("/api/health")
def health():
    return {"status": "ok"}


# Serve the vanilla-JS frontend on the same origin. Mounted AFTER the API
# routers so /api/* routes match first (plan Task 4).
FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"
app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
