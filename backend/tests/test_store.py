import time

import pytest
from bluff_game.storage.room_store import MemoryRoomStore


@pytest.mark.asyncio
async def test_memory_store():
    store = MemoryRoomStore()
    await store.set("A", {"x": 1}, 10)
    assert (await store.get("A"))["x"] == 1
    event = {"player_id": "p1", "emote": "clap", "created_at": time.time()}
    await store.publish_emote("A", event)
    assert await store.recent_emotes("A") == [event]
    await store.touch_presence("A", "p1")
    assert (await store.room_presence("A"))["p1"] == "online"
    await store.mark_left("A", "p1")
    await store.touch_presence("A", "p1")
    assert (await store.room_presence("A"))["p1"] == "left"
    await store.set("expired", {"x": 1}, 0)
    assert await store.get("expired") is None
    await store.delete("A")
    assert await store.room_presence("A") == {}
