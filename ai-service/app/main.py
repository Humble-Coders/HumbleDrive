
from fastapi import FastAPI, Depends
from app.core.auth import require_supervisor
from fastapi.middleware.cors import CORSMiddleware
from app.api.assistant import router as assistant_router
from app.core.config import settings

app = FastAPI(
    title="Humble Drive AI Assistant",
    description="Read-only AI assistant for fleet supervisors",
    version="1.0.0"
)
app.include_router(assistant_router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        origin.strip()
        for origin in settings.CORS_ALLOWED_ORIGINS.split(",")
        if origin.strip()
    ],
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type"],
)

@app.get("/")
def root():
    return {
        "message": "Humble Drive AI Assistant API is running",
        "status": "healthy"
    }


@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "service": "ai-service"
    }


@app.get("/auth-check")
async def auth_check(supervisor: dict = Depends(require_supervisor)):
    return {
        "authenticated": True,
        "supervisor": supervisor
    }
