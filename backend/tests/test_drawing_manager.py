import time
from types import SimpleNamespace

import pytest

from bluff_game.api.drawing_manager import (
    DrawingManager,
    DrawingPlayer,
    DrawingRoom,
    _bot_sketch,
)
from bluff_game.avatars import FREE_AVATARS
from bluff_game.bot_identities import bot_identity
from bluff_game.drawing_words import PROMPTS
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

    assert not changed
    room.selection_started_at -= 4
    changed = await manager._tick(room)
    assert changed
    assert room.status == "playing"
    assert room.word == "house"
    assert room.strokes == []
    assert room.bot_drawing_plan
    manager._run_bot_drawing(room, room.turn_started_at + 6)
    assert len(room.strokes) == 1
    next_stroke_at = room.bot_drawing_plan[0]["at"]
    assert next_stroke_at > 6
    assert not manager._run_bot_drawing(room, room.turn_started_at + next_stroke_at - 0.1)
    assert manager._run_bot_drawing(room, room.turn_started_at + next_stroke_at)
    assert len(room.strokes) == 2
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


def test_bot_sketches_are_word_specific():
    assert _bot_sketch("house") != _bot_sketch("guitar")
    assert _bot_sketch("pizza") != _bot_sketch("banana")
    assert _bot_sketch("sailboat") != _bot_sketch("electric guitar")


def test_every_prompt_has_a_valid_bot_sketch():
    for word in PROMPTS:
        sketch = _bot_sketch(word)
        assert sketch, word
        assert all(
            0 <= point[axis] <= 1
            for stroke in sketch
            for point in stroke["points"]
            for axis in ("x", "y")
        ), word


def test_bots_receive_random_free_local_avatars():
    bots = [
        bot_identity(seed=seed)
        for seed in ("bot-avatar-a", "bot-avatar-b", "bot-avatar-c")
    ]

    assert all(bot["avatar_id"] in FREE_AVATARS for bot in bots)
    assert all(bot["picture"].startswith("data:image/svg+xml;base64,") for bot in bots)
    assert len({bot["avatar_id"] for bot in bots}) > 1
