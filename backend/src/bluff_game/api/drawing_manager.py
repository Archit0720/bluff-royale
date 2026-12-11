import random
import secrets
import time
from dataclasses import dataclass, field

from ..config import ROOM_TTL_SECONDS
from ..drawing_words import choose_prompts, hint_for

MAX_PLAYERS = 8
TURN_SECONDS = 60
RATING_SECONDS = 7
WORD_SELECTION_SECONDS = 7
HINT_INTERVAL_SECONDS = 20
MAX_STROKES = 120
ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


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
        return room

    async def save(self, room):
        await self.store.set(self._key(room.id), room, ROOM_TTL_SECONDS)

    @staticmethod
    def player_for_user(room, user_id):
        player_id = next(
            (pid for pid, uid in room.seat_users.items() if uid == user_id),
            None,
        )
        player = next((p for p in room.players if p.id == player_id), None)
        if player is None:
            raise PermissionError("You are not a player in this Drawing & Guess room.")
        return player

    def _tick(self, room):
        now = time.time()
        if (
            room.status == "choosing"
            and room.selection_started_at is not None
            and now - room.selection_started_at >= WORD_SELECTION_SECONDS
        ):
            self._choose_word(
                room,
                random.choice(room.word_choices)["word"],
                started_at=now,
            )
        if (
            room.status == "playing"
            and room.turn_started_at is not None
            and now - room.turn_started_at >= TURN_SECONDS
        ):
            self._start_rating(room, timed_out=True)
        if (
            room.status == "rating"
            and room.rating_started_at is not None
            and now - room.rating_started_at >= RATING_SECONDS
        ):
            self._advance(room)

    async def _get_for_room_user(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            before = (room.status, room.drawer_index)
            self._tick(room)
            if before != (room.status, room.drawer_index):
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

    async def create(self, user_id, player_name):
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
        )
        await self.save(room)
        await self.store.touch_presence(self._key(room.id), player.id)
        return room, player

    async def join(self, room_id, user_id, player_name):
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
            await self.save(room)
            await self.store.touch_presence(key, player.id)
            return room, player

    async def start(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            self.player_for_user(room, user_id)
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
        room.messages = [{
            "id": secrets.token_urlsafe(8),
            "type": "system",
            "text": f"{drawer.name} is drawing. Guess the word!",
            "created_at": time.time(),
        }]

    def _start_rating(self, room, timed_out=False):
        drawer_id = room.drawer_order[room.drawer_index]
        drawer = next(player for player in room.players if player.id == drawer_id)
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
            "is_host": room.creator_id == user_id,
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
            self._tick(room)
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
            self._tick(room)
            player = self.player_for_user(room, user_id)
            self._require_drawer(room, player)
            if len(room.strokes) >= MAX_STROKES:
                raise ValueError("This round has reached its drawing stroke limit.")
            room.strokes.append(stroke)
            await self.save(room)

    async def clear_canvas(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            self._tick(room)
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

    async def guess(self, room_id, user_id, text):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            self._tick(room)
            player = self.player_for_user(room, user_id)
            if room.status != "playing":
                raise RuntimeError("Guesses are only accepted during a drawing turn.")
            drawer_id = room.drawer_order[room.drawer_index]
            if player.id == drawer_id:
                raise PermissionError("The drawer cannot guess their own word.")
            guess_text = text.strip()[:100]
            if not guess_text:
                raise ValueError("Enter a guess or a short chat message.")
            already_guessed = player.id in room.guessed
            is_reaction = not any(character.isalnum() for character in guess_text)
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
            await self.save(room)
            return correct

    async def chat(self, room_id, user_id, text):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            self._tick(room)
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
            self._tick(room)
            player = self.player_for_user(room, user_id)
            if room.status != "rating":
                raise RuntimeError("Drawing ratings are only open after a turn.")
            drawer_id = room.drawer_order[room.drawer_index]
            if player.id == drawer_id:
                raise PermissionError("You cannot rate your own drawing.")
            if player.id in room.ratings:
                raise ValueError("You have already rated this drawing.")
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
            await self.save(room)

    async def public_room(self, room, user_id):
        room, player = await self._get_for_room_user(room.id, user_id)
        key = self._key(room.id)
        presence = await self.store.room_presence(key)
        return {
            "game_id": room.id,
            "game_type": "drawing_guess",
            "status": room.status,
            "is_host": room.creator_id == user_id,
            "is_spectator": player is None,
            "player_id": player.id if player else None,
            "players": [
                {
                    "id": item.id,
                    "name": item.name,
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
