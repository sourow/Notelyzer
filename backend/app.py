import asyncio
from contextlib import asynccontextmanager, suppress
from pathlib import Path
import time

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from controller.auth_controller import require_user
from controller.auth_controller import router as auth_router
from controller.docs_controller import router as docs_router
from controller.documents_controller import router as documents_router
from controller.tutor_controller import router as tutor_router
from controller.voice_controller import router as voice_router
from service import document_repository


@asynccontextmanager
async def lifespan(application: FastAPI):
    async def cleanup():
        while True:
            await asyncio.sleep(60)
            document_repository.sweep_expired()

    application.state.started_at = time.time()
    document_repository.sweep_expired()
    task = asyncio.create_task(cleanup())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task


app = FastAPI(title="Notelyzer", lifespan=lifespan, docs_url="/api/docs", redoc_url=None)
app.state.started_at = time.time()

# Open CORS for local dev (vanilla-JS frontend served on another port).
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)
app.include_router(docs_router)
app.include_router(documents_router, dependencies=[Depends(require_user)])
app.include_router(tutor_router, dependencies=[Depends(require_user)])
app.include_router(voice_router, dependencies=[Depends(require_user)])


@app.get("/api/health")
def health():
    return {"status": "ok"}


# Mount last so API routes take precedence over the static site.
FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"
app.mount("/", StaticFiles(directory=FRONTEND_DIR, html=True), name="frontend")
