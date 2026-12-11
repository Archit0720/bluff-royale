from contextlib import asynccontextmanager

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
    store = MemoryRoomStore()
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