import asyncio
from contextlib import asynccontextmanager, suppress
import mimetypes

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
import config
from controllers import documents, voice
from services import store

mimetypes.add_type("text/javascript", ".mjs")
mimetypes.add_type("text/javascript", ".js")


@asynccontextmanager
async def lifespan(app):
    store.initialize()
    async def cleanup():
        while True:
            await asyncio.sleep(60)
            await asyncio.to_thread(store.sweep)
    task = asyncio.create_task(cleanup())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task

app = FastAPI(title="Notelyzer", docs_url="/api/docs", redoc_url=None, lifespan=lifespan)
app.include_router(documents.router)
app.include_router(voice.router)


@app.middleware("http")
async def private_headers(request: Request, call_next):
    result = await call_next(request)
    if request.url.path.startswith("/api/"):
        result.headers["Cache-Control"] = "no-store"
    result.headers["X-Content-Type-Options"] = "nosniff"
    result.headers["Referrer-Policy"] = "no-referrer"
    return result


@app.get("/api/health")
def health():
    return {"status":"ok"}


@app.get("/prompt/download")
def prompt_download():
    return FileResponse(config.BASE.parent/"MASTER_PROMPT.md", filename="MASTER_PROMPT.txt", media_type="text/plain")


def shell():
    return FileResponse(config.FRONT/"index.html")

for path in ("/","/app","/demo-user","/audit","/admin","/demo-admin","/prompt","/docs",
             "/architecture","/data","/security","/presentation","/pitchdeck"):
    app.add_api_route(path, shell, include_in_schema=False)
app.mount("/", StaticFiles(directory=config.FRONT), name="assets")

