import time
from types import SimpleNamespace

import pytest

from bluff_game.api.drawing_manager import (
    DrawingManager,
    DrawingPlayer,
    DrawingRoom,
)
from bluff_game.storage.room_store import MemoryRoomStore


@pytest.mark.asyncio
async def test_quick_match_schedules_bots_to_draw():
    manager = DrawingManager(MemoryRoomStore(), SimpleNamespace())
    human = DrawingPlayer("human-seat", "Human")
    room = DrawingRoom(
        id="ABCDE",
        creator_id="human",
        players=[human],
        seat_users={human.id: "human"},
        matchmaking=True,
        matchmaking_deadline=time.time() - 1,
    )

    manager._sync_search(room)

    assert room.status == "choosing"
    assert room.drawer_order[0] == human.id
    assert any(player_id in room.bot_players for player_id in room.drawer_order)


@pytest.mark.asyncio
async def test_bot_drawer_generates_a_sketch():
    manager = DrawingManager(MemoryRoomStore(), SimpleNamespace())
    human = DrawingPlayer("human-seat", "Human")
    bot = DrawingPlayer("bot-seat", "Bot")
    room = DrawingRoom(
        id="ABCDE",
        creator_id="human",
        players=[human, bot],
        seat_users={human.id: "human"},
        status="choosing",
        drawer_order=[bot.id, human.id],
        word_choices=[{"word": "house"}],
        selection_started_at=time.time(),
        bot_players={bot.id},
    )

    changed = await manager._tick(room)

    assert changed
    assert room.status == "playing"
    assert room.word == "house"
    assert room.strokes
    assert all(
        0 <= point[axis] <= 1
        for stroke in room.strokes
        for point in stroke["points"]
        for axis in ("x", "y")
    )


@pytest.mark.asyncio
async def test_three_missed_quick_draw_turns_transfer_seat_to_bot():
    store = MemoryRoomStore()
    manager = DrawingManager(store, SimpleNamespace())
    player = DrawingPlayer("human-seat", "Human")
    room = DrawingRoom(
        id="ABCDE",
        creator_id="human",
        players=[player],
        seat_users={player.id: "human"},
        status="playing",
        drawer_order=[player.id],
        word="house",
        turn_started_at=time.time() - 61,
        matchmaking=True,
    )

    for missed in range(1, 4):
        if missed > 1:
            room.status = "playing"
            room.turn_started_at = time.time() - 61
            room.strokes = []
        await manager._tick(room)
        if missed < 3:
            assert room.missed_turns[player.id] == missed

    assert player.id in room.bot_players
    assert player.id not in room.seat_users
    assert "human" in room.auto_kicked_users
    with pytest.raises(PermissionError, match="missing three turns"):
        manager.player_for_user(room, "human")
    events = await store.recent_emotes(manager._key(room.id))
    assert events[0]["system_event"] == "missed_turn_kick"


@pytest.mark.asyncio
async def test_drawing_resets_quick_match_missed_turn_streak():
    store = MemoryRoomStore()
    manager = DrawingManager(store, SimpleNamespace())
    player = DrawingPlayer("human-seat", "Human")
    room = DrawingRoom(
        id="ABCDE",
        creator_id="human",
        players=[player],
        seat_users={player.id: "human"},
        status="playing",
        drawer_order=[player.id],
        turn_started_at=time.time(),
        matchmaking=True,
        missed_turns={player.id: 2},
    )
    await manager.save(room)

    await manager.add_stroke(
        room.id,
        "human",
        {"points": [{"x": 0.2, "y": 0.2}], "color": "#000000", "width": 4},
    )

    assert player.id not in room.missed_turns
