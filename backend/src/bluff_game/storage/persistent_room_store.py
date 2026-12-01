import asyncio
import json
import time
from contextlib import asynccontextmanager
from dataclasses import fields, is_dataclass
from enum import Enum

from sqlalchemy import Float, String, Text, delete, select
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker

from ..card import Card, Rank, Suit
from ..game import (
    BluffGame,
    ChallengeResult,
    CloseRoundResult,
    GameStatus,
    Play,
    SkipResult,
)
from ..player import Player
from ..teen_patti import TeenPattiGame, TeenPattiPlayer
from ..api.manager import Room
from ..api.teen_patti_manager import TeenPattiRoom
from .room_store import (
    EMOTE_LIMIT,
    EMOTE_TTL_SECONDS,
    PRESENCE_TTL_SECONDS,
    RoomStore,
)


class RoomStoreBase(DeclarativeBase):
    pass


class StoredRoom(RoomStoreBase):
    __tablename__ = "active_rooms"

    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    payload: Mapped[str] = mapped_column(Text)
    expires_at: Mapped[float] = mapped_column(Float)
    emotes: Mapped[str] = mapped_column(Text, default="[]")
    presence: Mapped[str] = mapped_column(Text, default="{}")


_TYPES = {
    cls.__name__: cls
    for cls in (
        Card,
        Rank,
        Suit,
        Player,
        Play,
        ChallengeResult,
        SkipResult,
        CloseRoundResult,
        GameStatus,
        BluffGame,
        Room,
        TeenPattiPlayer,
        TeenPattiGame,
        TeenPattiRoom,
    )
}


def _encode(value):
    if isinstance(value, Enum):
        return {"$enum": type(value).__name__, "value": value.value}
    if is_dataclass(value) or isinstance(value, (BluffGame, TeenPattiGame)):
        names = (
            (item.name for item in fields(value))
            if is_dataclass(value)
            else vars(value)
        )
        return {
            "$object": type(value).__name__,
            "fields": {name: _encode(getattr(value, name)) for name in names},
        }
    if isinstance(value, tuple):
        return {"$tuple": [_encode(item) for item in value]}
    if isinstance(value, set):
        return {"$set": [_encode(item) for item in value]}
    if isinstance(value, list):
        return [_encode(item) for item in value]
    if isinstance(value, dict):
        return {key: _encode(item) for key, item in value.items()}
    return value


def _decode(value):
    if isinstance(value, list):
        return [_decode(item) for item in value]
    if not isinstance(value, dict):
        return value
    if "$enum" in value:
        enum_type = _TYPES[value["$enum"]]
        return enum_type(value["value"])
    if "$tuple" in value:
        return tuple(_decode(item) for item in value["$tuple"])
    if "$set" in value:
        return set(_decode(item) for item in value["$set"])
    if "$object" in value:
        instance_type = _TYPES[value["$object"]]
        instance = instance_type.__new__(instance_type)
        for name, item in value["fields"].items():
            object.__setattr__(instance, name, _decode(item))
        return instance
    return {key: _decode(item) for key, item in value.items()}


class PersistentRoomStore(RoomStore):
    def __init__(self, engine):
        RoomStoreBase.metadata.create_all(engine)
        self.sessions = sessionmaker(engine, expire_on_commit=False)
        self.locks = {}

    async def get(self, key):
        with self.sessions() as session:
            row = session.get(StoredRoom, key)
            if row is None:
                return None
            if row.expires_at <= time.time():
                session.delete(row)
                session.commit()
                return None
            return _decode(json.loads(row.payload))

    async def set(self, key, value, ttl):
        with self.sessions.begin() as session:
            row = session.get(StoredRoom, key)
            if row is None:
                row = StoredRoom(key=key, payload="", expires_at=0)
                session.add(row)
            row.payload = json.dumps(_encode(value), separators=(",", ":"))
            row.expires_at = time.time() + ttl

    async def delete(self, key):
        with self.sessions.begin() as session:
            session.execute(delete(StoredRoom).where(StoredRoom.key == key))

    async def publish_emote(self, key, event):
        with self.sessions.begin() as session:
            row = session.get(StoredRoom, key)
            if row is None:
                return
            recent = [
                item for item in json.loads(row.emotes)
                if item["created_at"] > time.time() - EMOTE_TTL_SECONDS
            ]
            row.emotes = json.dumps(
                [event, *recent[: EMOTE_LIMIT - 1]],
                separators=(",", ":"),
            )

    async def recent_emotes(self, key):
        with self.sessions.begin() as session:
            row = session.get(StoredRoom, key)
            if row is None:
                return []
            recent = [
                item for item in json.loads(row.emotes)
                if item["created_at"] > time.time() - EMOTE_TTL_SECONDS
            ][:EMOTE_LIMIT]
            row.emotes = json.dumps(recent, separators=(",", ":"))
            return recent

    async def touch_presence(self, key, player_id):
        with self.sessions.begin() as session:
            row = session.get(StoredRoom, key)
            if row is None:
                return
            presence = json.loads(row.presence)
            current = presence.get(player_id)
            now = time.time()
            if current is not None and current["status"] == "left":
                return
            if (
                current is not None
                and now - current["at"] < PRESENCE_TTL_SECONDS / 3
            ):
                return
            presence[player_id] = {"status": "online", "at": now}
            row.presence = json.dumps(presence, separators=(",", ":"))

    async def mark_left(self, key, player_id):
        with self.sessions.begin() as session:
            row = session.get(StoredRoom, key)
            if row is None:
                return
            presence = json.loads(row.presence)
            presence[player_id] = {"status": "left", "at": time.time()}
            row.presence = json.dumps(presence, separators=(",", ":"))

    async def room_presence(self, key):
        with self.sessions() as session:
            row = session.get(StoredRoom, key)
            if row is None:
                return {}
            now = time.time()
            return {
                player_id: (
                    "left"
                    if event["status"] == "left"
                    or now - event["at"] > PRESENCE_TTL_SECONDS
                    else "online"
                )
                for player_id, event in json.loads(row.presence).items()
            }

    @asynccontextmanager
    async def room_lock(self, key):
        lock = self.locks.setdefault(key, asyncio.Lock())
        async with lock:
            yield
