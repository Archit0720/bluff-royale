import secrets
import time
from dataclasses import dataclass, field

from ..config import ROOM_TTL_SECONDS, SEEP_TURN_SECONDS
from ..seep import SeepGame, SeepPlayer

ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


@dataclass
class SeepRoom:
    id: str
    creator_id: str
    players: list[SeepPlayer] = field(default_factory=list)
    seat_users: dict[str, str] = field(default_factory=dict)
    seat_profiles: dict[str, dict] = field(default_factory=dict)
    spectators: dict[str, dict] = field(default_factory=dict)
    game: SeepGame | None = None
    mode: str | None = None
    started_at: float = 0
    history_saved: bool = False

    @property
    def status(self):
        return self.game.status if self.game else "waiting"


class SeepManager:
    def __init__(self, store, history):
        self.store = store
        self.history = history

    @staticmethod
    def _key(room_id):
        return f"seep:{room_id.upper()}"

    async def get(self, room_id):
        room = await self.store.get(self._key(room_id))
        if room is None:
            raise KeyError("Seep room not found.")
        return room

    async def save(self, room):
        await self.store.set(self._key(room.id), room, ROOM_TTL_SECONDS)

    @staticmethod
    def player_for_user(room, user_id):
        player_id = next(
            (pid for pid, owner_id in room.seat_users.items() if owner_id == user_id),
            None,
        )
        player = next((item for item in room.players if item.id == player_id), None)
        if player is None:
            raise PermissionError("You are not a player at this Seep table.")
        return player

    async def get_for_user(self, room_id, user_id):
        room, player = await self.get_for_room_user(room_id, user_id)
        if player is None:
            raise PermissionError("You are spectating this Seep table.")
        return room, player

    async def get_for_room_user(self, room_id, user_id):
        room = await self.get(room_id)
        key = self._key(room.id)
        if user_id in room.spectators:
            await self.store.touch_presence(key, f"spectator:{user_id}")
            return room, None
        player = self.player_for_user(room, user_id)
        await self.store.touch_presence(key, player.id)
        return room, player

    async def create(self, user_id, player_name, profile=None):
        name = player_name.strip()
        if not name:
            raise ValueError("Player name cannot be empty.")
        room_id = "".join(secrets.choice(ROOM_ALPHABET) for _ in range(5))
        player = SeepPlayer(secrets.token_urlsafe(12), name)
        room = SeepRoom(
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
            if room.game is not None:
                raise RuntimeError("The Seep match has already started.")
            if len(room.players) >= 4:
                raise ValueError("Seep rooms support up to four players.")
            if user_id in room.seat_users.values():
                raise ValueError("You already have a seat at this Seep table.")
            if user_id in room.spectators:
                raise ValueError("Leave spectator mode before joining as a player.")
            if any(item.name.casefold() == name.casefold() for item in room.players):
                raise ValueError("Name already used.")
            player = SeepPlayer(secrets.token_urlsafe(12), name)
            room.players.append(player)
            room.seat_users[player.id] = user_id
            room.seat_profiles[player.id] = profile or {}
            await self.save(room)
            await self.store.touch_presence(key, player.id)
            return room, player

    async def start(self, room_id, user_id, mode):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            self.player_for_user(room, user_id)
            if room.creator_id != user_id:
                raise PermissionError("Only the host can start the Seep match.")
            if room.game is not None:
                raise RuntimeError("The Seep match has already started.")
            expected = 2 if mode == "1v1" else 4 if mode == "2v2" else 0
            if not expected:
                raise ValueError("Choose either 1v1 or 2v2.")
            if len(room.players) != expected:
                raise ValueError(f"Seep {mode} requires exactly {expected} players.")
            room.mode = mode
            room.started_at = time.time()
            room.game = SeepGame(room.players, mode, turn_seconds=SEEP_TURN_SECONDS)
            room.game.start()
            await self.save(room)
            return room

    async def bid(self, room_id, user_id, value):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            player = self.player_for_user(room, user_id)
            if room.game is None:
                raise RuntimeError("The Seep match has not started.")
            room.game.bid(player.id, value)
            await self.save(room)
            return room

    async def act(self, room_id, user_id, action, card, floor_ids=None, house_value=None):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            player = self.player_for_user(room, user_id)
            if room.game is None:
                raise RuntimeError("The Seep match has not started.")
            room.game.act(player.id, action, card, floor_ids, house_value)
            if room.game.status == "finished" and not room.history_saved:
                self.history.save_seep_match(room)
                room.history_saved = True
            await self.save(room)
            return room

    async def next_deal(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            self.player_for_user(room, user_id)
            if room.creator_id != user_id:
                raise PermissionError("Only the host can deal the next hand.")
            if room.game is None:
                raise RuntimeError("The Seep match has not started.")
            room.game.next_deal()
            await self.save(room)
            return room

    async def rematch(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            self.player_for_user(room, user_id)
            if room.creator_id != user_id:
                raise PermissionError("Only the host can start a rematch.")
            if room.game is None or room.game.status != "finished":
                raise RuntimeError("A rematch is available once the match has finished.")
            room.game = SeepGame(room.players, room.mode, turn_seconds=SEEP_TURN_SECONDS)
            room.game.start()
            room.started_at = time.time()
            room.history_saved = False
            await self.save(room)
            return room

    async def spectate(self, room_id, user_id, profile=None):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            if user_id in room.seat_users.values():
                raise ValueError("You already have a player seat at this Seep table.")
            room.spectators[user_id] = profile or {}
            await self.save(room)
            await self.store.touch_presence(key, f"spectator:{user_id}")
            return room

    async def remove_spectator(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            if room.spectators.pop(user_id, None) is None:
                raise PermissionError("You are not spectating this Seep table.")
            await self.store.mark_left(key, f"spectator:{user_id}")
            await self.save(room)

    async def public_room(self, room, user_id):
        room, player = await self.get_for_room_user(room.id, user_id)
        key = self._key(room.id)
        presence = await self.store.room_presence(key)
        return {
            "game_id": room.id,
            "game_type": "seep",
            "status": room.status,
            "mode": room.mode,
            "is_host": room.creator_id == user_id,
            "is_spectator": player is None,
            "player_id": player.id if player else None,
            "players": [
                {
                    "id": item.id,
                    "name": item.name,
                    "picture": room.seat_profiles.get(item.id, {}).get("picture"),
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

    async def public_state(self, room_id, user_id):
        room, player = await self.get_for_room_user(room_id, user_id)
        if room.game is None:
            raise RuntimeError("The Seep match has not started.")
        if room.game.turn_expired():
            async with self.store.room_lock(self._key(room.id)):
                room = await self.get(room_id)
                if room.game.auto_play_if_expired():
                    if room.game.status == "finished" and not room.history_saved:
                        self.history.save_seep_match(room)
                        room.history_saved = True
                    await self.save(room)
        state = room.game.public_state(player.id if player else None)
        state["game_id"] = room.id
        state["is_host"] = room.creator_id == user_id
        state["is_spectator"] = player is None
        presence = await self.store.room_presence(self._key(room.id))
        state["spectators"] = [
            profile.get("display_name") or "Spectator"
            for spectator_id, profile in room.spectators.items()
            if presence.get(f"spectator:{spectator_id}") == "online"
        ]
        state["deal_history"] = room.game.deal_history
        state["recent_emotes"] = await self.store.recent_emotes(self._key(room.id))
        return state

    async def chat(self, room_id, user_id, message):
        room, player = await self.get_for_room_user(room_id, user_id)
        if room.game is None or room.status in ("finished", "waiting"):
            raise RuntimeError("Chat is available while a Seep match is in progress.")
        text = message.strip()[:120]
        if not text:
            raise ValueError("Enter a chat message.")
        profile = room.spectators.get(user_id, {})
        event = {
            "player_id": player.id if player else f"spectator:{user_id}",
            "player_name": player.name if player else profile.get("display_name", "Spectator"),
            "kind": "custom",
            "custom_text": text,
            "created_at": time.time(),
        }
        await self.store.publish_emote(self._key(room.id), event)
        return {"sent": True}