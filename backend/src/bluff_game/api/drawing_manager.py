import random
import secrets
import time
from dataclasses import dataclass, field
from math import cos, pi, sin

from ..bot_identities import bot_identity
from ..config import ROOM_TTL_SECONDS
from ..drawing_words import choose_prompts, hint_for
from ..matchmaking import (
    extend_for_human,
    human_count,
    lobby_fields,
    open_search,
    search_plan,
)
from .missed_turns import (
    MISSED_TURN_LIMIT,
    announce_auto_takeover,
    hand_over_to_bot,
    record_missed_turn,
    reset_missed_turns,
)

MAX_PLAYERS = 8
TURN_SECONDS = 60
RATING_SECONDS = 7
WORD_SELECTION_SECONDS = 7
HINT_INTERVAL_SECONDS = 20
MAX_STROKES = 120
ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
MIN_QUICK_ROUNDS = 3
BOT_INK = "#17212b"


def _bot_stroke(points):
    return {
        "points": [{"x": x, "y": y} for x, y in points],
        "color": BOT_INK,
        "width": 6,
    }


def _ellipse(cx, cy, rx, ry, count=18):
    return [
        (
            cx + cos(2 * pi * index / count) * rx,
            cy + sin(2 * pi * index / count) * ry,
        )
        for index in range(count + 1)
    ]


def _bot_sketch(word):
    word = word.casefold()
    if any(item in word for item in ("house", "home", "hut", "cabin", "castle", "building")):
        paths = [
            [(0.18, 0.48), (0.5, 0.2), (0.82, 0.48), (0.76, 0.48), (0.76, 0.82), (0.24, 0.82), (0.24, 0.48), (0.18, 0.48)],
            [(0.42, 0.82), (0.42, 0.62), (0.58, 0.62), (0.58, 0.82)],
            [(0.31, 0.53), (0.4, 0.53), (0.4, 0.61), (0.31, 0.61), (0.31, 0.53)],
            [(0.6, 0.53), (0.69, 0.53), (0.69, 0.61), (0.6, 0.61), (0.6, 0.53)],
        ]
    elif any(item in word for item in ("car", "bus", "truck", "train", "bicycle", "bike")):
        paths = [
            [(0.16, 0.62), (0.25, 0.43), (0.65, 0.43), (0.81, 0.62), (0.84, 0.72), (0.16, 0.72), (0.16, 0.62)],
            [(0.34, 0.45), (0.39, 0.32), (0.59, 0.32), (0.68, 0.45)],
            _ellipse(0.31, 0.73, 0.08, 0.08),
            _ellipse(0.69, 0.73, 0.08, 0.08),
        ]
    elif any(item in word for item in ("fish", "whale", "shark", "dolphin")):
        paths = [
            _ellipse(0.48, 0.5, 0.28, 0.18),
            [(0.73, 0.5), (0.88, 0.36), (0.87, 0.64), (0.73, 0.5)],
            _ellipse(0.34, 0.46, 0.018, 0.018, 10),
            [(0.35, 0.56), (0.47, 0.62), (0.57, 0.56)],
        ]
    elif any(item in word for item in ("flower", "rose", "plant", "tree")):
        paths = [
            [(0.5, 0.47), (0.5, 0.83)],
            [(0.5, 0.66), (0.37, 0.58), (0.3, 0.63), (0.43, 0.7), (0.5, 0.66)],
            [(0.5, 0.73), (0.64, 0.63), (0.71, 0.68), (0.57, 0.77), (0.5, 0.73)],
            *[
                _ellipse(
                    0.5 + cos(2 * pi * index / 6) * 0.1,
                    0.37 + sin(2 * pi * index / 6) * 0.1,
                    0.075,
                    0.075,
                    12,
                )
                for index in range(6)
            ],
            _ellipse(0.5, 0.37, 0.07, 0.07),
        ]
    elif any(item in word for item in ("cat", "dog", "tiger", "lion", "bear", "fox", "wolf")):
        paths = [
            _ellipse(0.5, 0.52, 0.28, 0.25),
            [(0.3, 0.37), (0.27, 0.2), (0.43, 0.31), (0.3, 0.37)],
            [(0.57, 0.31), (0.73, 0.2), (0.7, 0.37), (0.57, 0.31)],
            _ellipse(0.41, 0.48, 0.025, 0.035, 10),
            _ellipse(0.59, 0.48, 0.025, 0.035, 10),
            [(0.47, 0.59), (0.5, 0.56), (0.53, 0.59), (0.5, 0.62), (0.47, 0.59)],
            [(0.5, 0.62), (0.47, 0.68), (0.42, 0.67)],
            [(0.5, 0.62), (0.53, 0.68), (0.58, 0.67)],
        ]
    else:
        paths = [
            _ellipse(0.5, 0.47, 0.24, 0.24),
            [(0.38, 0.42), (0.4, 0.42)],
            [(0.58, 0.42), (0.6, 0.42)],
            [(0.4, 0.58), (0.45, 0.64), (0.55, 0.64), (0.6, 0.58)],
            [(0.5, 0.71), (0.5, 0.86), (0.36, 0.91)],
            [(0.5, 0.86), (0.64, 0.91)],
        ]
    return [_bot_stroke(path) for path in paths]

BOT_GUESS_CHATTER = ("lol", "hmm", "ooh", "so close", "wait what", "😂", "nice one", "getting there")
BOT_GUESS_CLOSE = (
    "is it an animal?", "i can see it", "almost", "hmm 🤔", "got it soon",
)


@dataclass
class DrawingPlayer:
    id: str
    name: str
    score: int = 0
    turns_drawn: int = 0
    ratings_total: int = 0
    ratings_count: int = 0


@dataclass
class DrawingRoom:
    id: str
    creator_id: str
    players: list[DrawingPlayer]
    seat_users: dict[str, str]
    status: str = "waiting"
    drawer_order: list[str] = field(default_factory=list)
    drawer_index: int = 0
    word: str = ""
    word_hint: str = ""
    word_choices: list[dict] = field(default_factory=list)
    selection_started_at: float | None = None
    turn_started_at: float | None = None
    rating_started_at: float | None = None
    strokes: list[dict] = field(default_factory=list)
    messages: list[dict] = field(default_factory=list)
    guessed: set[str] = field(default_factory=set)
    ratings: dict[str, int] = field(default_factory=dict)
    round_results: list[dict] = field(default_factory=list)
    started_at: float | None = None
    history_saved: bool = False
    spectators: dict[str, dict] = field(default_factory=dict)
    seat_profiles: dict[str, dict] = field(default_factory=dict)
    bot_players: set[str] = field(default_factory=set)
    matchmaking: bool = False
    matchmaking_started_at: float | None = None
    matchmaking_deadline: float | None = None
    bot_arrivals: list[float] = field(default_factory=list)
    bot_plan: list[dict] = field(default_factory=list)
    missed_turns: dict[str, int] = field(default_factory=dict)
    auto_kicked_users: set[str] = field(default_factory=set)


_ROOM_DEFAULTS = {
    "seat_profiles": dict,
    "bot_players": set,
    "bot_arrivals": list,
    "bot_plan": list,
    "missed_turns": dict,
    "auto_kicked_users": set,
    "matchmaking": lambda: False,
    "matchmaking_started_at": lambda: None,
    "matchmaking_deadline": lambda: None,
}


class DrawingManager:
    def __init__(self, store, history):
        self.store = store
        self.history = history

    @staticmethod
    def _key(room_id):
        return f"drawing-guess:{room_id.upper()}"

    async def get(self, room_id):
        room = await self.store.get(self._key(room_id))
        if room is None:
            raise KeyError("Drawing & Guess room not found.")
        if not hasattr(room, "spectators"):
            room.spectators = {}
        for attribute, factory in _ROOM_DEFAULTS.items():
            if not hasattr(room, attribute):
                setattr(room, attribute, factory())
        return room

    async def save(self, room):
        await self.store.set(self._key(room.id), room, ROOM_TTL_SECONDS)

    @staticmethod
    def player_for_user(room, user_id):
        if user_id in getattr(room, "auto_kicked_users", set()):
            raise PermissionError(
                "You were removed from this quick match after missing three turns."
            )
        player_id = next(
            (pid for pid, uid in room.seat_users.items() if uid == user_id),
            None,
        )
        player = next((p for p in room.players if p.id == player_id), None)
        if player is None:
            raise PermissionError("You are not a player in this Drawing & Guess room.")
        return player

    async def _tick(self, room):
        now = time.time()
        changed = False
        if room.status == "waiting" and room.matchmaking:
            return self._sync_search(room)
        if room.status == "choosing":
            drawer_id = room.drawer_order[room.drawer_index]
            if drawer_id in room.bot_players:
                self._choose_word(
                    room,
                    random.choice(room.word_choices)["word"],
                    started_at=now,
                )
                changed = True
            elif (
                room.selection_started_at is not None
                and now - room.selection_started_at >= WORD_SELECTION_SECONDS
            ):
                self._choose_word(
                    room,
                    random.choice(room.word_choices)["word"],
                    started_at=now,
                )
                changed = True
        if room.bot_players and room.status == "playing":
            changed = self._run_bot_guessers(room, now) or changed
        if (
            room.status == "playing"
            and room.turn_started_at is not None
            and now - room.turn_started_at >= TURN_SECONDS
        ):
            kicked_player_id = self._start_rating(room, timed_out=True)
            if kicked_player_id:
                await announce_auto_takeover(
                    self.store,
                    self._key(room.id),
                    kicked_player_id,
                )
            changed = True
        if room.bot_players and room.status == "rating":
            changed = self._run_bot_raters(room, now) or changed
        if (
            room.status == "rating"
            and room.rating_started_at is not None
            and now - room.rating_started_at >= RATING_SECONDS
        ):
            self._advance(room)
            changed = True
        return changed

    # ------------------------------------------------------- quick match

    def _add_bot(self, room):
        identity = bot_identity(
            seed=f"{room.id}:{secrets.token_hex(3)}",
            taken=[item.name for item in room.players],
        )
        bot = DrawingPlayer(secrets.token_urlsafe(12), identity["name"])
        room.players.append(bot)
        room.bot_players.add(bot.id)
        room.seat_profiles[bot.id] = identity
        return bot

    def _sync_search(self, room):
        if room.status != "waiting" or not room.matchmaking:
            return False
        wanted, target, closed = search_plan(room, MAX_PLAYERS)
        changed = False
        bots = [item for item in room.players if item.id in room.bot_players]
        while len(bots) > target:
            bot = bots.pop()
            room.players.remove(bot)
            room.bot_players.discard(bot.id)
            room.seat_profiles.pop(bot.id, None)
            changed = True
        while len(bots) < wanted:
            bots.append(self._add_bot(room))
            changed = True
        if closed and len(room.players) >= 2:
            humans = [item.id for item in room.players if item.id not in room.bot_players]
            bot_ids = [item.id for item in room.players if item.id in room.bot_players]
            random.shuffle(humans)
            random.shuffle(bot_ids)
            order = humans + bot_ids
            while len(order) < MIN_QUICK_ROUNDS:
                order.extend(order[:MIN_QUICK_ROUNDS - len(order)])
            room.drawer_order = order
            room.drawer_index = 0
            room.started_at = time.time()
            room.matchmaking_deadline = None
            self._start_turn(room)
            changed = True
        return changed

    async def _lobby_alive(self, room):
        presence = await self.store.room_presence(self._key(room.id))
        return any(
            presence.get(player.id, "online") != "left"
            for player in room.players
            if player.id not in room.bot_players
        )

    async def quick_match(self, user_id, player_name, profile=None):
        async with self.store.room_lock("matchmaking:drawing"):
            now = time.time()
            candidate = None
            for room in list(getattr(self.store, "data", {}).values()):
                if not isinstance(room, DrawingRoom) or not getattr(room, "matchmaking", False):
                    continue
                if room.status != "waiting":
                    continue
                if user_id in room.seat_users.values():
                    return room, self.player_for_user(room, user_id)
                if (
                    candidate is None
                    and now < (room.matchmaking_deadline or 0)
                    and human_count(room) < MAX_PLAYERS
                    and await self._lobby_alive(room)
                ):
                    candidate = room

            if candidate is None:
                room, player = await self.create(user_id, player_name)
                room.seat_profiles[player.id] = profile or {}
                open_search(room, now)
                await self.save(room)
                return room, player

            room = candidate
            name = player_name.strip()
            if any(item.name.casefold() == name.casefold() for item in room.players):
                name = f"{name[:26]}_{secrets.randbelow(90) + 10}"
            player = DrawingPlayer(secrets.token_urlsafe(12), name)
            room.players.append(player)
            room.seat_users[player.id] = user_id
            room.seat_profiles[player.id] = profile or {}
            extend_for_human(room, now)
            await self.save(room)
            await self.store.touch_presence(self._key(room.id), player.id)
            return room, player

    async def leave_lobby(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            player = self.player_for_user(room, user_id)
            await self.store.mark_left(key, player.id)
            if room.status == "waiting" and room.matchmaking:
                room.players.remove(player)
                room.seat_users.pop(player.id, None)
                room.seat_profiles.pop(player.id, None)
                if human_count(room) == 0:
                    room.players.clear()
                    room.bot_players.clear()
                    room.matchmaking = False
                await self.save(room)
            return {"left": True}

    # --------------------------------------------------------------- bots

    @staticmethod
    def _plan_bot_round(room):
        """Schedule when each bot guesses, chats and whether it solves the word."""
        drawer_id = room.drawer_order[room.drawer_index]
        plan = []
        decoys = [item["word"] for item in choose_prompts([room.word], 4)]
        for bot_id in room.bot_players:
            if bot_id == drawer_id:
                continue
            skill = room.seat_profiles.get(bot_id, {}).get("skill", "balanced")
            solve_chance = {"cautious": 0.55, "balanced": 0.66, "bold": 0.62, "calculated": 0.8}[skill]
            if random.random() < solve_chance:
                plan.append({"bot": bot_id, "at": random.uniform(13, 50), "kind": "correct", "text": room.word})
            for _ in range(random.randint(0, 2)):
                plan.append({"bot": bot_id, "at": random.uniform(4, 46), "kind": "guess", "text": random.choice(decoys)})
            if random.random() < 0.55:
                plan.append({"bot": bot_id, "at": random.uniform(6, 48), "kind": "chat", "text": random.choice(BOT_GUESS_CHATTER + BOT_GUESS_CLOSE)})
        # guesses that come in after the correct answer would be ignored; keep them before it
        for entry in plan:
            if entry["kind"] == "guess":
                correct = next((e for e in plan if e["bot"] == entry["bot"] and e["kind"] == "correct"), None)
                if correct and entry["at"] >= correct["at"]:
                    entry["at"] = max(2.0, correct["at"] - random.uniform(2, 8))
        room.bot_plan = sorted(plan, key=lambda item: item["at"])

    def _run_bot_guessers(self, room, now):
        if room.turn_started_at is None or not room.bot_plan:
            return False
        elapsed = now - room.turn_started_at
        changed = False
        remaining = []
        for entry in room.bot_plan:
            if entry["at"] > elapsed:
                remaining.append(entry)
                continue
            bot = next((item for item in room.players if item.id == entry["bot"]), None)
            if bot is None or bot.id in room.guessed or room.status != "playing":
                continue
            # a human guesser would wait until there is something on the canvas
            if entry["kind"] != "chat" and len(room.strokes) < (2 if entry["kind"] == "correct" else 1):
                entry["at"] = elapsed + random.uniform(1.5, 3.5)
                remaining.append(entry)
                continue
            self._apply_guess(room, bot, entry["text"], as_chat=entry["kind"] == "chat")
            changed = True
        room.bot_plan = remaining
        return changed

    def _run_bot_raters(self, room, now):
        if room.rating_started_at is None or not room.bot_plan:
            return False
        elapsed = now - room.rating_started_at
        changed = False
        remaining = []
        for entry in room.bot_plan:
            if entry["at"] > elapsed:
                remaining.append(entry)
                continue
            bot = next((item for item in room.players if item.id == entry["bot"]), None)
            if bot is not None and bot.id not in room.ratings:
                self._apply_rating(room, bot, entry["value"])
                changed = True
        room.bot_plan = remaining
        return changed

    @staticmethod
    def _plan_bot_ratings(room):
        drawer_id = room.drawer_order[room.drawer_index]
        busy = min(1.0, len(room.strokes) / 12)
        room.bot_plan = sorted(
            (
                {
                    "bot": bot_id,
                    "at": random.uniform(1.2, 5.2),
                    "value": max(1, min(5, round(random.gauss(2.6 + busy * 1.6, 0.9)))),
                }
                for bot_id in room.bot_players
                if bot_id != drawer_id
            ),
            key=lambda item: item["at"],
        )

    async def _get_for_room_user(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            before = (room.status, room.drawer_index)
            changed = await self._tick(room)
            if changed or before != (room.status, room.drawer_index):
                await self.save(room)
        if user_id in room.spectators:
            await self.store.touch_presence(key, f"spectator:{user_id}")
            return room, None
        player = self.player_for_user(room, user_id)
        await self.store.touch_presence(key, player.id)
        return room, player

    async def _get_for_user(self, room_id, user_id):
        room, player = await self._get_for_room_user(room_id, user_id)
        if player is None:
            raise PermissionError("Spectators cannot take part in the drawing game.")
        return room, player

    async def get_for_user(self, room_id, user_id):
        return await self._get_for_user(room_id, user_id)

    async def create(self, user_id, player_name, profile=None):
        name = player_name.strip()
        if not name:
            raise ValueError("Player name cannot be empty.")
        room_id = "".join(secrets.choice(ROOM_ALPHABET) for _ in range(5))
        player = DrawingPlayer(secrets.token_urlsafe(12), name)
        room = DrawingRoom(
            id=room_id,
            creator_id=user_id,
            players=[player],
            seat_users={player.id: user_id},
            seat_profiles={player.id: profile or {}},
        )
        await self.save(room)
        await self.store.touch_presence(self._key(room.id), player.id)
        return room, player

    async def join(self, room_id, user_id, player_name, profile=None):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            name = player_name.strip()
            if not name:
                raise ValueError("Player name cannot be empty.")
            if room.status != "waiting":
                raise RuntimeError("This drawing game has already started.")
            if len(room.players) >= MAX_PLAYERS:
                raise ValueError("Drawing & Guess rooms support up to 8 players.")
            if user_id in room.seat_users.values():
                raise ValueError("You already have a seat in this room.")
            if any(player.name.casefold() == name.casefold() for player in room.players):
                raise ValueError("Name already used.")
            if user_id in room.spectators:
                raise ValueError("Leave spectator mode before joining as a player.")
            player = DrawingPlayer(secrets.token_urlsafe(12), name)
            room.players.append(player)
            room.seat_users[player.id] = user_id
            room.seat_profiles[player.id] = profile or {}
            await self.save(room)
            await self.store.touch_presence(key, player.id)
            return room, player

    async def start(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            self.player_for_user(room, user_id)
            if room.matchmaking:
                raise PermissionError("Quick match tables start automatically.")
            if room.creator_id != user_id:
                raise PermissionError("Only the host can start the drawing game.")
            if room.status != "waiting":
                raise RuntimeError("This drawing game has already started.")
            if len(room.players) < 2:
                raise ValueError("At least 2 players are required.")
            room.drawer_order = [player.id for player in room.players]
            random.shuffle(room.drawer_order)
            room.drawer_index = 0
            room.started_at = time.time()
            self._start_turn(room)
            await self.save(room)
            return room

    @staticmethod
    def _start_turn(room):
        drawer_id = room.drawer_order[room.drawer_index]
        drawer = next(player for player in room.players if player.id == drawer_id)
        drawer.turns_drawn += 1
        previous_words = [
            result["word"] for result in room.round_results[-30:]
        ]
        room.word = ""
        room.word_hint = ""
        room.word_choices = choose_prompts(previous_words)
        room.selection_started_at = time.time()
        room.turn_started_at = None
        room.rating_started_at = None
        room.status = "choosing"
        room.strokes = []
        room.ratings = {}
        room.guessed = set()
        room.messages = []
        room.messages.append({
            "id": secrets.token_urlsafe(8),
            "type": "system",
            "text": f"{drawer.name} is choosing a secret word.",
            "created_at": time.time(),
        })

    @staticmethod
    def _choose_word(room, word, started_at=None):
        choice = next(
            (
                option for option in room.word_choices
                if option["word"].casefold() == word.casefold()
            ),
            None,
        )
        if choice is None:
            raise ValueError("Choose one of the four words shown on your screen.")
        drawer_id = room.drawer_order[room.drawer_index]
        drawer = next(player for player in room.players if player.id == drawer_id)
        room.word = choice["word"]
        room.word_hint = hint_for(room.word, 0)
        room.word_choices = []
        room.selection_started_at = None
        room.turn_started_at = started_at if started_at is not None else time.time()
        room.status = "playing"
        if room.bot_players:
            DrawingManager._plan_bot_round(room)
        room.messages = [{
            "id": secrets.token_urlsafe(8),
            "type": "system",
            "text": f"{drawer.name} is drawing. Guess the word!",
            "created_at": time.time(),
        }]
        if drawer_id in room.bot_players:
            room.strokes = _bot_sketch(room.word)

    def _start_rating(self, room, timed_out=False):
        drawer_id = room.drawer_order[room.drawer_index]
        drawer = next(player for player in room.players if player.id == drawer_id)
        kicked_player_id = None
        if (
            timed_out
            and room.matchmaking
            and not room.strokes
            and drawer.id not in room.bot_players
        ):
            missed_turns = record_missed_turn(room, drawer.id)
            if missed_turns >= MISSED_TURN_LIMIT:
                hand_over_to_bot(room, drawer.id)
                kicked_player_id = drawer.id
                room.messages.append({
                    "id": secrets.token_urlsafe(8),
                    "type": "system",
                    "text": f"{drawer.name} was moved to automatic play after missing three drawing turns.",
                    "created_at": time.time(),
                })
        room.status = "rating"
        room.rating_started_at = time.time()
        room.turn_started_at = None
        room.round_results.append({
            "drawer_id": drawer.id,
            "drawer_name": drawer.name,
            "word": room.word,
            "strokes": list(room.strokes),
            "ratings": [],
            "timed_out": timed_out,
        })
        if len(room.round_results) > MAX_PLAYERS:
            room.round_results = room.round_results[-MAX_PLAYERS:]
        room.bot_plan = []
        if room.bot_players:
            DrawingManager._plan_bot_ratings(room)
        return kicked_player_id

    def _advance(self, room):
        if room.status != "rating":
            return
        if room.drawer_index + 1 >= len(room.drawer_order):
            room.status = "finished"
            room.rating_started_at = None
            if not room.history_saved:
                self.history.save_drawing_match(room)
            return
        room.drawer_index += 1
        self._start_turn(room)

    async def state(self, room_id, user_id):
        room, player = await self._get_for_room_user(room_id, user_id)
        drawer_id = (
            room.drawer_order[room.drawer_index]
            if room.drawer_order and room.drawer_index < len(room.drawer_order)
            else None
        )
        now = time.time()
        time_left = (
            max(0, TURN_SECONDS - int(now - room.turn_started_at))
            if room.status == "playing" and room.turn_started_at is not None
            else 0
        )
        elapsed = (
            int(now - room.turn_started_at)
            if room.status == "playing" and room.turn_started_at is not None
            else 0
        )
        hint = None
        if room.status == "playing" and elapsed >= HINT_INTERVAL_SECONDS:
            hint = room.word_hint
        if room.status == "playing" and elapsed >= HINT_INTERVAL_SECONDS * 2:
            hint = hint_for(room.word, 1)
            reveal_count = min(len(room.word), max(1, len(room.word) // 3))
            pattern = "".join(
                letter.upper() if index < reveal_count or letter == " " else "_"
                for index, letter in enumerate(room.word)
            )
            hint = f"{hint} · {pattern}"
        current_result = room.round_results[-1] if room.status == "rating" and room.round_results else None
        return {
            "game_id": room.id,
            "status": room.status,
            "is_host": room.creator_id == user_id and not room.matchmaking,
            "matchmaking": room.matchmaking,
            "is_spectator": player is None,
            "player_id": player.id if player else None,
            "drawer_id": drawer_id,
            "is_drawer": player is not None and player.id == drawer_id,
            "word": (
                room.word
                if player is not None
                and player.id == drawer_id
                and room.status == "playing"
                else None
            ),
            "word_choices": (
                [choice["word"] for choice in room.word_choices]
                if player is not None and player.id == drawer_id and room.status == "choosing"
                else []
            ),
            "selection_time_left": (
                max(
                    0,
                    WORD_SELECTION_SECONDS
                    - int(now - room.selection_started_at),
                )
                if room.status == "choosing"
                and room.selection_started_at is not None
                else 0
            ),
            "hint": hint,
            "time_left": time_left,
            "rating_time_left": (
                max(0, RATING_SECONDS - int(now - room.rating_started_at))
                if room.status == "rating" and room.rating_started_at is not None
                else 0
            ),
            "players": [
                {
                    "id": item.id,
                    "name": item.name,
                    "picture": room.seat_profiles.get(item.id, {}).get("picture"),
                    "is_bot": item.id in room.bot_players,
                    "score": item.score,
                    "turns_drawn": item.turns_drawn,
                    "average_rating": (
                        round(item.ratings_total / item.ratings_count, 1)
                        if item.ratings_count else None
                    ),
                    "guessed": item.id in room.guessed,
                }
                for item in room.players
            ],
            "strokes": room.strokes if room.status in ("playing", "rating") else [],
            "messages": room.messages[-50:],
            "round_result": current_result,
            "ratings": room.ratings,
            "my_rating": room.ratings.get(player.id) if player else None,
            "rounds_played": len(room.round_results),
            "rounds_total": len(room.drawer_order),
        }

    async def choose_word(self, room_id, user_id, word):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            await self._tick(room)
            player = self.player_for_user(room, user_id)
            if room.status != "choosing":
                raise RuntimeError("Word selection is not open.")
            if room.drawer_order[room.drawer_index] != player.id:
                raise PermissionError("Only the current drawer can choose a word.")
            self._choose_word(room, word)
            await self.save(room)

    async def add_stroke(self, room_id, user_id, stroke):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            await self._tick(room)
            player = self.player_for_user(room, user_id)
            self._require_drawer(room, player)
            if len(room.strokes) >= MAX_STROKES:
                raise ValueError("This round has reached its drawing stroke limit.")
            reset_missed_turns(room, player.id)
            room.strokes.append(stroke)
            await self.save(room)

    async def clear_canvas(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            await self._tick(room)
            player = self.player_for_user(room, user_id)
            self._require_drawer(room, player)
            room.strokes.clear()
            await self.save(room)

    @staticmethod
    def _require_drawer(room, player):
        if room.status != "playing":
            raise RuntimeError("Drawing is only available during a drawing turn.")
        if room.drawer_order[room.drawer_index] != player.id:
            raise PermissionError("Only the current drawer can change the canvas.")

    def _apply_guess(self, room, player, text, as_chat=False):
        drawer_id = room.drawer_order[room.drawer_index]
        guess_text = text.strip()[:100]
        if not guess_text:
            raise ValueError("Enter a guess or a short chat message.")
        already_guessed = player.id in room.guessed
        is_reaction = as_chat or not any(character.isalnum() for character in guess_text)
        correct = not already_guessed and not is_reaction and (
            _normalize_guess(guess_text) == _normalize_guess(room.word)
        )
        room.messages.append({
            "id": secrets.token_urlsafe(8),
            "type": (
                "correct" if correct
                else "chat" if already_guessed or is_reaction
                else "guess"
            ),
            "player_id": player.id,
            "player_name": player.name,
            "text": (
                f"{player.name} guessed it!"
                if correct else guess_text
            ),
            "created_at": time.time(),
        })
        if correct:
            room.guessed.add(player.id)
            player.score += max(5, 10 + room_time_left(room))
            drawer = next(item for item in room.players if item.id == drawer_id)
            drawer.score += 5
            if all(
                item.id == drawer_id or item.id in room.guessed
                for item in room.players
            ):
                self._start_rating(room)
        room.messages = room.messages[-50:]
        return correct

    @staticmethod
    def _apply_rating(room, player, value):
        drawer_id = room.drawer_order[room.drawer_index]
        room.ratings[player.id] = value
        drawer = next(item for item in room.players if item.id == drawer_id)
        drawer.ratings_total += value
        drawer.ratings_count += 1
        if room.round_results:
            room.round_results[-1]["ratings"].append({
                "player_id": player.id,
                "player_name": player.name,
                "value": value,
            })

    async def guess(self, room_id, user_id, text):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            await self._tick(room)
            player = self.player_for_user(room, user_id)
            if room.status != "playing":
                raise RuntimeError("Guesses are only accepted during a drawing turn.")
            drawer_id = room.drawer_order[room.drawer_index]
            if player.id == drawer_id:
                raise PermissionError("The drawer cannot guess their own word.")
            correct = self._apply_guess(room, player, text)
            await self.save(room)
            return correct

    async def chat(self, room_id, user_id, text):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            await self._tick(room)
            if room.status not in ("choosing", "playing", "rating"):
                raise RuntimeError("Chat is available while a game is in progress.")
            player_id = next(
                (pid for pid, uid in room.seat_users.items() if uid == user_id),
                None,
            )
            if player_id is not None:
                player = self.player_for_user(room, user_id)
                player_name = player.name
            elif user_id in room.spectators:
                profile = room.spectators[user_id]
                player_id = f"spectator:{user_id}"
                player_name = profile.get("display_name") or "Spectator"
            else:
                raise PermissionError("You are not a member of this drawing room.")
            message = text.strip()[:100]
            if not message:
                raise ValueError("Enter a chat message.")
            room.messages.append({
                "id": secrets.token_urlsafe(8),
                "type": "chat",
                "player_id": player_id,
                "player_name": player_name,
                "text": message,
                "created_at": time.time(),
            })
            room.messages = room.messages[-50:]
            await self.save(room)

    async def spectate(self, room_id, user_id, profile=None):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            if user_id in room.seat_users.values():
                raise ValueError("You already have a player seat in this room.")
            room.spectators[user_id] = profile or {}
            await self.save(room)
            await self.store.touch_presence(key, f"spectator:{user_id}")
            return room

    async def remove_spectator(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            if room.spectators.pop(user_id, None) is None:
                raise PermissionError("You are not spectating this room.")
            await self.store.mark_left(key, f"spectator:{user_id}")
            await self.save(room)

    async def rate(self, room_id, user_id, value):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            await self._tick(room)
            player = self.player_for_user(room, user_id)
            if room.status != "rating":
                raise RuntimeError("Drawing ratings are only open after a turn.")
            drawer_id = room.drawer_order[room.drawer_index]
            if player.id == drawer_id:
                raise PermissionError("You cannot rate your own drawing.")
            if player.id in room.ratings:
                raise ValueError("You have already rated this drawing.")
            self._apply_rating(room, player, value)
            await self.save(room)

    async def public_room(self, room, user_id):
        room, player = await self._get_for_room_user(room.id, user_id)
        key = self._key(room.id)
        presence = await self.store.room_presence(key)
        return {
            "game_id": room.id,
            "game_type": "drawing_guess",
            "status": room.status,
            "is_host": room.creator_id == user_id and not room.matchmaking,
            "is_spectator": player is None,
            "player_id": player.id if player else None,
            **lobby_fields(room, MAX_PLAYERS),
            "players": [
                {
                    "id": item.id,
                    "name": item.name,
                    "picture": room.seat_profiles.get(item.id, {}).get("picture"),
                    "is_bot": item.id in room.bot_players,
                    "score": item.score,
                    "presence": presence.get(item.id, "online"),
                }
                for item in room.players
            ],
            "spectators": [
                profile.get("display_name") or "Spectator"
                for spectator_id, profile in room.spectators.items()
                if presence.get(f"spectator:{spectator_id}") == "online"
            ],
        }


def _normalize_guess(value):
    return "".join(character for character in value.casefold() if character.isalnum())


def room_time_left(room):
    if room.turn_started_at is None:
        return 0
    return max(0, TURN_SECONDS - int(time.time() - room.turn_started_at))
