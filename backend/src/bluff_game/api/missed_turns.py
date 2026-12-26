import time

MISSED_TURN_LIMIT = 3


def record_missed_turn(room, player_id):
    missed_turns = getattr(room, "missed_turns", None)
    if missed_turns is None:
        missed_turns = {}
        room.missed_turns = missed_turns
    count = missed_turns.get(player_id, 0) + 1
    missed_turns[player_id] = count
    return count


def reset_missed_turns(room, player_id):
    if getattr(room, "matchmaking", False):
        getattr(room, "missed_turns", {}).pop(player_id, None)


def hand_over_to_bot(room, player_id):
    bot_players = getattr(room, "bot_players", None)
    if bot_players is None:
        bot_players = set()
        room.bot_players = bot_players
    bot_players.add(player_id)

    seat_users = getattr(room, "seat_users", {})
    user_id = seat_users.pop(player_id, None)
    if user_id:
        kicked_users = getattr(room, "auto_kicked_users", None)
        if kicked_users is None:
            kicked_users = set()
            room.auto_kicked_users = kicked_users
        kicked_users.add(user_id)

    getattr(room, "missed_turns", {}).pop(player_id, None)
    return user_id


async def announce_auto_takeover(store, room_key, player_id):
    await store.mark_left(room_key, player_id)
    await store.publish_emote(
        room_key,
        {
            "player_id": player_id,
            "kind": "system",
            "system_event": "missed_turn_kick",
            "created_at": time.time(),
        },
    )
