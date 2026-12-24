from contextlib import asynccontextmanager
import time

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from ..config import (
    ALLOWED_ORIGINS,
    DATABASE_URL,
    GOOGLE_CLIENT_ID,
)
from ..auth import AuthService
from ..history import History
from ..storage.room_store import MemoryRoomStore, SnapshotRoomStore
from .manager import Manager
from .routes import router
from .auth_routes import router as auth_router
from .analytics_routes import router as analytics_router
from .feedback_routes import router as feedback_router
from .teen_patti_manager import TeenPattiManager
from .teen_patti_routes import router as teen_patti_router
from .social_routes import router as social_router
from .drawing_manager import DrawingManager
from .drawing_routes import router as drawing_router
from .seep_manager import SeepManager
from .seep_routes import router as seep_router


@asynccontextmanager
async def lifespan(app):
    history = History(DATABASE_URL)
    store = SnapshotRoomStore(history.engine)
    app.state.history = history
    app.state.auth = AuthService(history.Session, GOOGLE_CLIENT_ID)
    app.state.manager = Manager(store, history)
    app.state.teen_patti_manager = TeenPattiManager(store, history)
    app.state.drawing_manager = DrawingManager(store, history)
    app.state.seep_manager = SeepManager(SnapshotRoomStore(history.engine), history)

    yield


app = FastAPI(
    title="PlayAdda API",
    version="0.9.0",
    lifespan=lifespan,
)


_rate_windows = {}

@app.middleware("http")
async def security_headers(request, call_next):
    if request.method == "POST":
        now = time.time()
        key = (request.client.host if request.client else "unknown", request.url.path)
        events = [stamp for stamp in _rate_windows.get(key, []) if now - stamp < 60]
        limit = 20 if any(word in request.url.path for word in ("chat", "dialogue", "custom", "report")) else 120
        if len(events) >= limit:
            from fastapi.responses import JSONResponse
            return JSONResponse(status_code=429, content={"detail": "Too many requests. Please wait a moment."})
        events.append(now)
        _rate_windows[key] = events
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Content-Security-Policy"] = "default-src 'self'; script-src 'self' https://accounts.google.com https://apis.google.com 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https://bluff-royale-kuuq.onrender.com; frame-src https://accounts.google.com; frame-ancestors 'none'"
    return response


app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


app.include_router(router)
app.include_router(auth_router)
app.include_router(analytics_router)
app.include_router(feedback_router)
app.include_router(teen_patti_router)
app.include_router(drawing_router)
app.include_router(seep_router)
app.include_router(social_router)


@app.get("/health")
def health():
    return {
        "status": "ok",
        "version": "0.9.0",
        "room_storage": "memory",
    }