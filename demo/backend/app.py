from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from controller.documents_controller import router as documents_router

app = FastAPI(title="Notelyzer")

# Open CORS for local dev (vanilla-JS frontend served on another port).
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(documents_router)


@app.get("/api/health")
def health():
    return {"status": "ok"}
