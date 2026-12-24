"""Shared quick-match lobby rules for every game.

A quick-match room is an open lobby with no host. It searches for other real
players for a short window; when the window closes (or the table fills with
real players) the remaining seats are topped up with computer-controlled
players and the game starts. Bots trickle into the lobby one at a time so the
search looks like a normal live lobby.
"""

import random
import time

SEARCH_SECONDS = 10.0
HUMAN_JOIN_GRACE = 4.0
FIRST_ARRIVAL = 2.4
LAST_ARRIVAL = SEARCH_SECONDS - 1.6
MAX_ARRIVALS = 4

# real players already in the lobby -> (min bots, max bots) to add
BOTS_FOR_HUMANS = {1: (3, 4), 2: (1, 2), 3: (1, 1)}


def bots_for(humans: int, max_seats: int, rng: random.Random) -> int:
    low, high = BOTS_FOR_HUMANS.get(humans, (0, 0))
    count = rng.randint(low, high)
    return max(0, min(count, max_seats - humans))


def open_search(room, now: float | None = None):
    now = time.time() if now is None else now
    room.matchmaking = True
    room.matchmaking_started_at = now
    room.matchmaking_deadline = now + SEARCH_SECONDS
    rng = random.Random(f"{room.id}:arrivals")
    room.bot_arrivals = sorted(rng.uniform(FIRST_ARRIVAL, LAST_ARRIVAL) + now for _ in range(MAX_ARRIVALS))


def extend_for_human(room, now: float | None = None):
    now = time.time() if now is None else now
    room.matchmaking_deadline = max(room.matchmaking_deadline or now, now + HUMAN_JOIN_GRACE)


def human_count(room) -> int:
    bots = getattr(room, "bot_players", set())
    return sum(1 for player in room.players if player.id not in bots)


def search_plan(room, max_seats: int, now: float | None = None):
    """-> (bots wanted right now, final bot target, search window closed)."""
    now = time.time() if now is None else now
    humans = human_count(room)
    target = bots_for(humans, max_seats, random.Random(f"{room.id}:{humans}"))
    if humans >= max_seats:
        return 0, 0, True
    deadline = getattr(room, "matchmaking_deadline", None) or now
    if now >= deadline:
        return target, target, True
    arrived = sum(1 for stamp in getattr(room, "bot_arrivals", ()) if stamp <= now)
    return min(target, arrived), target, False


def search_seconds_left(room, now: float | None = None) -> int:
    now = time.time() if now is None else now
    deadline = getattr(room, "matchmaking_deadline", None)
    if deadline is None:
        return 0
    return max(0, int(deadline - now + 0.999))


def lobby_fields(room, max_seats: int, min_seats: int = 2) -> dict:
    """Extra room-payload fields the lobby UI needs."""
    return {
        "matchmaking": bool(getattr(room, "matchmaking", False)),
        "search_seconds_left": search_seconds_left(room) if getattr(room, "matchmaking", False) else 0,
        "search_seconds_total": int(SEARCH_SECONDS),
        "max_seats": max_seats,
        "min_seats": min_seats,
    }


# ---------------------------------------------------------------- chatter

_EMOTES = {
    "win": ("cool", "fire", "crown", "clap"),
    "caught": ("wow", "laugh", "sweat", "eyes"),
    "lose": ("sweat", "shrug", "wow", "heart"),
    "idle": ("eyes", "cool", "shrug", "bluff"),
}
_LINES = {
    "win": ("gg", "easy one 😎", "told you 😄", "that's how it's done", "nice round"),
    "caught": ("ouch 😅", "ok that was good", "you saw it!", "sharp eyes", "hmm fair enough"),
    "lose": ("oof", "next one is mine", "unlucky 😅", "well played", "lucky you 😂"),
    "idle": ("hmm 🤔", "your move", "thinking...", "let's go", "this is getting spicy"),
}


def bot_reaction(mood: str, player_id: str, player_name: str, rng: random.Random, now: float | None = None):
    """A believable emote or one-liner, or None (bots stay quiet most turns)."""
    now = time.time() if now is None else now
    if rng.random() < 0.55:
        return {
            "player_id": player_id,
            "player_name": player_name,
            "emote": rng.choice(_EMOTES.get(mood, _EMOTES["idle"])),
            "created_at": now,
        }
    return {
        "player_id": player_id,
        "player_name": player_name,
        "kind": "custom",
        "custom_text": rng.choice(_LINES.get(mood, _LINES["idle"])),
        "created_at": now,
    }
