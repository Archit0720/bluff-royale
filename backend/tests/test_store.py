import time

import pytest
from bluff_game.api.manager import Manager
from bluff_game.api.teen_patti_manager import TeenPattiManager
from bluff_game.history import History
from bluff_game.storage.persistent_room_store import PersistentRoomStore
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


@pytest.mark.asyncio
async def test_persistent_store_restores_active_bluff_and_teen_patti_rooms(tmp_path):
    database_url = f"sqlite:///{(tmp_path / 'rooms.sqlite').as_posix()}"
    history = History(database_url)
    first_store = PersistentRoomStore(history.engine)
    bluff = Manager(first_store, history)
    teen_patti = TeenPattiManager(first_store, history)

    bluff_room, _ = await bluff.create(
        "Bluff Host",
        "bluff-host",
        {"picture": "https://example.test/host.png"},
    )
    await bluff.join(bluff_room.id, "Bluff Guest", "bluff-guest")
    await bluff.start(bluff_room.id, "bluff-host")

    teen_room, _ = await teen_patti.create(
        "teen-host",
        "Teen Host",
        {"picture": "https://example.test/teen.png"},
    )
    await teen_patti.join(teen_room.id, "teen-guest", "Teen Guest")
    await teen_patti.start(teen_room.id, "teen-host", 3)

    restarted_history = History(database_url)
    restarted_store = PersistentRoomStore(restarted_history.engine)
    restored_bluff = await restarted_store.get(bluff_room.id)
    restored_teen_patti = await restarted_store.get(
        teen_patti._key(teen_room.id),
    )

    assert restored_bluff.status == "playing"
    assert restored_bluff.players[0].card_count > 0
    assert restored_bluff.seat_profiles[restored_bluff.players[0].id]["picture"] == (
        "https://example.test/host.png"
    )
    assert restored_teen_patti.status == "playing"
    assert restored_teen_patti.game.players[0].cards
    assert restored_teen_patti.seat_profiles[
        restored_teen_patti.players[0].id
    ]["picture"] == "https://example.test/teen.png"

    await restarted_store.touch_presence(bluff_room.id, "player")
    await restarted_store.publish_emote(
        bluff_room.id,
        {"player_id": "player", "emote": "clap", "created_at": time.time()},
    )
    assert (await first_store.room_presence(bluff_room.id))["player"] == "online"
    assert len(await first_store.recent_emotes(bluff_room.id)) == 1
