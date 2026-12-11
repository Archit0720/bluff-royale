import asyncio
import logging
import pickle
import time
from abc import ABC, abstractmethod
from contextlib import asynccontextmanager

from sqlalchemy import text

log = logging.getLogger(__name__)

EMOTE_TTL_SECONDS = 30
EMOTE_LIMIT = 18
PRESENCE_TTL_SECONDS = 12


class RoomStore(ABC):
    @abstractmethod
    async def get(self, key):
        ...

    @abstractmethod
    async def set(self, key, value, ttl):
        ...

    @abstractmethod
    async def delete(self, key):
        ...

    @abstractmethod
    async def publish_emote(self, key, event):
        ...

    @abstractmethod
    async def recent_emotes(self, key):
        ...

    @abstractmethod
    async def touch_presence(self, key, player_id):
        ...

    @abstractmethod
    async def mark_left(self, key, player_id):
        ...

    @abstractmethod
    async def room_presence(self, key):
        ...


class MemoryRoomStore(RoomStore):
    def __init__(self):
        self.data = {}
        self.expirations = {}
        self.locks = {}
        self.emotes = {}
        self.presence = {}

    async def get(self, key):
        expires_at = self.expirations.get(key)
        if expires_at is not None and expires_at <= time.time():
            await self.delete(key)
            return None
        return self.data.get(key)

    async def set(self, key, value, ttl):
        self.data[key] = value
        self.expirations[key] = time.time() + ttl

    async def delete(self, key):
        self.data.pop(key, None)
        self.expirations.pop(key, None)
        self.emotes.pop(key, None)
        self.presence.pop(key, None)

    async def publish_emote(self, key, event):
        recent = [
            item
            for item in self.emotes.get(key, [])
            if item["created_at"] > time.time() - EMOTE_TTL_SECONDS
        ]
        recent.insert(0, event)
        self.emotes[key] = recent[:EMOTE_LIMIT]

    async def recent_emotes(self, key):
        recent = [
            item
            for item in self.emotes.get(key, [])
            if item["created_at"] > time.time() - EMOTE_TTL_SECONDS
        ]
        self.emotes[key] = recent
        return recent

    async def touch_presence(self, key, player_id):
        room = self.presence.setdefault(key, {})
        current = room.get(player_id)
        if current is None or current["status"] != "left":
            room[player_id] = {"status": "online", "at": time.time()}

    async def mark_left(self, key, player_id):
        self.presence.setdefault(key, {})[player_id] = {
            "status": "left",
            "at": time.time(),
        }

    async def room_presence(self, key):
        now = time.time()
        return {
            player_id: (
                "left"
                if event["status"] == "left"
                or now - event["at"] > PRESENCE_TTL_SECONDS
                else "online"
            )
            for player_id, event in self.presence.get(key, {}).items()
        }

    @asynccontextmanager
    async def room_lock(self, key):
        lock = self.locks.setdefault(key, asyncio.Lock())
        async with lock:
            yield


class SnapshotRoomStore(MemoryRoomStore):
    """Memory store that also snapshots rooms to the SQL database.

    Live rooms stay in memory, so gameplay never waits on the database. Saves are
    queued and written by a background thread (only the newest snapshot of each
    room is kept), and a failed write is logged instead of failing the request.
    On a memory miss, such as after a restart, the room is restored from the DB.
    """

    def __init__(self, engine):
        super().__init__()
        self.engine = engine
        self.pending = {}
        self.flusher = None
        blob = "BLOB" if engine.dialect.name == "sqlite" else "BYTEA"
        real = "FLOAT" if engine.dialect.name == "sqlite" else "DOUBLE PRECISION"
        try:
            with engine.begin() as connection:
                connection.execute(
                    text(
                        "CREATE TABLE IF NOT EXISTS room_snapshots ("
                        "key VARCHAR(64) PRIMARY KEY, "
                        f"payload {blob} NOT NULL, "
                        f"expires_at {real} NOT NULL)"
                    )
                )
        except Exception:
            log.exception("Could not prepare the room snapshot table.")

    async def set(self, key, value, ttl):
        await super().set(key, value, ttl)
        self.pending[key] = (pickle.dumps(value), time.time() + ttl)
        if self.flusher is None or self.flusher.done():
            self.flusher = asyncio.create_task(self._flush())

    async def _flush(self):
        while self.pending:
            key = next(iter(self.pending))
            payload, expires_at = self.pending.pop(key)
            try:
                await asyncio.to_thread(self._write, key, payload, expires_at)
            except Exception:
                log.exception("Could not save a room snapshot.")

    def _write(self, key, payload, expires_at):
        with self.engine.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO room_snapshots (key, payload, expires_at) "
                    "VALUES (:key, :payload, :expires_at) "
                    "ON CONFLICT (key) DO UPDATE SET "
                    "payload = excluded.payload, expires_at = excluded.expires_at"
                ),
                {"key": key, "payload": payload, "expires_at": expires_at},
            )

    def _read(self, key):
        with self.engine.begin() as connection:
            return connection.execute(
                text("SELECT payload, expires_at FROM room_snapshots WHERE key = :key"),
                {"key": key},
            ).first()

    def _remove(self, key):
        with self.engine.begin() as connection:
            connection.execute(
                text("DELETE FROM room_snapshots WHERE key = :key"), {"key": key}
            )

    async def get(self, key):
        room = await super().get(key)
        if room is not None:
            return room
        if key in self.pending:
            return None
        try:
            row = await asyncio.to_thread(self._read, key)
        except Exception:
            log.exception("Could not restore a room snapshot.")
            return None
        if row is None:
            return None
        if row.expires_at <= time.time():
            await self.delete(key)
            return None
        room = pickle.loads(bytes(row.payload))
        self.data[key] = room
        self.expirations[key] = row.expires_at
        return room

    async def delete(self, key):
        await super().delete(key)
        self.pending.pop(key, None)
        try:
            await asyncio.to_thread(self._remove, key)
        except Exception:
            log.exception("Could not delete a room snapshot.")
