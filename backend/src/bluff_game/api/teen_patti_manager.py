import secrets
import time
from dataclasses import dataclass, field

from ..config import ROOM_TTL_SECONDS
from ..teen_patti import (
    ANTE,
    MAX_PLAYERS,
    STARTING_COINS,
    TeenPattiGame,
    TeenPattiPlayer,
)

ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
HAND_LEADERBOARD_SECONDS = 4


@dataclass
class TeenPattiRoom:
    id: str
    creator_id: str
    players: list[TeenPattiPlayer] = field(default_factory=list)
    seat_users: dict[str, str] = field(default_factory=dict)
    seat_profiles: dict[str, dict] = field(default_factory=dict)
    game: TeenPattiGame | None = None
    started_at: float = 0
    history_saved: bool = False
    hands_limit: int = 5
    hands_played: int = 0
    hand_results: list[dict] = field(default_factory=list)
    hand_completed_at: float | None = None
    match_finished: bool = False
    spectators: dict[str, dict] = field(default_factory=dict)

    @property
    def status(self):
        if self.game is None:
            return "waiting"
        if self.match_finished:
            return "finished"
        if self.game.status == "finished":
            return "hand_complete"
        return self.game.status


class TeenPattiManager:
    def __init__(self, store, history):
        self.store = store
        self.history = history

    @staticmethod
    def _key(room_id):
        return f"teen-patti:{room_id.upper()}"

    async def get(self, room_id):
        room = await self.store.get(self._key(room_id))
        if room is None:
            raise KeyError("Teen Patti room not found.")
        return room

    async def save(self, room):
        await self.store.set(self._key(room.id), room, ROOM_TTL_SECONDS)

    def player_for_user(self, room, user_id):
        player_id = next(
            (player_id for player_id, owner_id in room.seat_users.items()
             if owner_id == user_id),
            None,
        )
        player = next(
            (player for player in room.players if player.id == player_id),
            None,
        )
        if player is None:
            raise PermissionError("You are not a player in this Teen Patti room.")
        return player

    async def get_for_user(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            if (
                room.hand_completed_at is not None
                and not room.match_finished
                and time.time() - room.hand_completed_at
                >= HAND_LEADERBOARD_SECONDS
            ):
                self._advance_after_hand(room)
                await self.save(room)
        if user_id in room.spectators:
            await self.store.touch_presence(
                key,
                f"spectator:{user_id}",
            )
            return room, None
        player = self.player_for_user(room, user_id)
        await self.store.touch_presence(key, player.id)
        return room, player

    async def create(self, user_id, player_name, profile=None):
        player_name = player_name.strip()
        if not player_name:
            raise ValueError("Player name cannot be empty.")
        room_id = "".join(secrets.choice(ROOM_ALPHABET) for _ in range(5))
        player = TeenPattiPlayer(secrets.token_urlsafe(12), player_name)
        room = TeenPattiRoom(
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
            player_name = player_name.strip()
            if not player_name:
                raise ValueError("Player name cannot be empty.")
            if room.status != "waiting":
                raise RuntimeError("Teen Patti hand already started.")
            if len(room.players) >= MAX_PLAYERS:
                raise ValueError("Teen Patti room is full.")
            if user_id in room.seat_users.values():
                raise ValueError("You already have a seat in this Teen Patti room.")
            if user_id in room.spectators:
                raise ValueError("Leave spectator mode before joining as a player.")
            if any(player.name.casefold() == player_name.casefold()
                   for player in room.players):
                raise ValueError("Name already used.")
            player = TeenPattiPlayer(secrets.token_urlsafe(12), player_name)
            room.players.append(player)
            room.seat_users[player.id] = user_id
            room.seat_profiles[player.id] = profile or {}
            await self.save(room)
            await self.store.touch_presence(key, player.id)
            return player

    async def start(self, room_id, user_id, hands=5):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            self.player_for_user(room, user_id)
            if room.creator_id != user_id:
                raise PermissionError("Only the room host can start Teen Patti.")
            if room.game is not None:
                return room
            if len(room.players) < 2:
                raise ValueError("At least 2 players are required.")
            self._begin_match(room, hands)
            await self.save(room)
            return room

    async def next_hand(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            self.player_for_user(room, user_id)
            if room.creator_id != user_id:
                raise PermissionError("Only the room host can start the next hand.")
            if room.status != "hand_complete":
                raise RuntimeError("The previous hand is not complete.")
            if (
                room.hand_completed_at is not None
                and time.time() - room.hand_completed_at
                < HAND_LEADERBOARD_SECONDS
            ):
                raise RuntimeError("The leaderboard pause is still in progress.")
            self._advance_after_hand(room)
            await self.save(room)
            return room

    async def rematch(self, room_id, user_id, hands=5):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            self.player_for_user(room, user_id)
            if room.creator_id != user_id:
                raise PermissionError("Only the room host can start a rematch.")
            if room.status != "finished":
                raise RuntimeError("The current match is not complete.")
            for player in room.players:
                player.coins = STARTING_COINS
                player.cards = ()
                player.seen = False
                player.folded = False
                player.top_ups = 0
                player.contributed = 0
                player.payout = 0
                player.eliminated = False
            self._begin_match(room, hands)
            await self.save(room)
            return room

    def _begin_match(self, room, hands):
        if type(hands) is not int or hands not in (3, 5, 10):
            raise ValueError("Choose a match length of 3, 5, or 10 hands.")
        room.hands_limit = hands
        room.hands_played = 0
        room.hand_results = []
        room.hand_completed_at = None
        room.match_finished = False
        room.history_saved = False
        room.started_at = time.time()
        self._start_hand(room, room.players)

    @staticmethod
    def _start_hand(room, players):
        room.game = TeenPattiGame(players)
        room.game.start()

    @staticmethod
    def _record_hand(room):
        game = room.game
        room.hands_played += 1
        room.hand_results.append(
            {
                "hand_number": room.hands_played,
                "winner_id": game.winner_id,
                "pot": game.pot,
                "players": [
                    {
                        "id": player.id,
                        "name": player.name,
                        "coins": player.coins,
                        "top_ups": player.top_ups,
                        "top_up_coins": player.top_ups * 20,
                        "contributed": player.contributed,
                        "payout": player.payout,
                        "net": player.payout - player.contributed,
                        "lost": max(0, player.contributed - player.payout),
                    }
                    for player in game.players
                ],
            }
        )

    def _finish_hand(self, room):
        self._record_hand(room)
        room.hand_completed_at = time.time()
        for player in room.players:
            player.eliminated = player.coins < ANTE
        eligible = [player for player in room.players if not player.eliminated]
        if room.hands_played >= room.hands_limit or len(eligible) < 2:
            room.match_finished = True
            self.history.save_teen_patti(room)

    def _advance_after_hand(self, room):
        eligible = []
        for player in room.players:
            player.eliminated = player.coins < ANTE
            if not player.eliminated:
                eligible.append(player)
        if len(eligible) < 2:
            room.match_finished = True
            if not room.history_saved:
                self.history.save_teen_patti(room)
            return
        self._start_hand(room, eligible)
        room.hand_completed_at = None

    async def act(self, room_id, user_id, action):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            player = self.player_for_user(room, user_id)
            if player.eliminated:
                raise PermissionError("You are out of this Teen Patti match.")
            if room.status != "playing":
                raise RuntimeError("There is no active Teen Patti hand.")
            room.game.act(player.id, action)
            if room.game.status == "finished":
                self._finish_hand(room)
            await self.save(room)
            return room

    async def public_room(self, room, user_id):
        presence = await self.store.room_presence(self._key(room.id))
        own_player_id = next(
            (
                player_id
                for player_id, owner_id in room.seat_users.items()
                if owner_id == user_id
            ),
            None,
        )
        own_player = next(
            (player for player in room.players if player.id == own_player_id),
            None,
        )
        hand_players = {
            player.id: player
            for player in room.game.players
        } if room.game else {}
        return {
            "game_id": room.id,
            "game_type": "teen_patti",
            "status": room.status,
            "is_host": own_player is not None and room.creator_id == user_id,
            "is_spectator": own_player is None or own_player.eliminated,
            "is_eliminated": bool(own_player and own_player.eliminated),
            "player_id": own_player_id,
            "hands_played": room.hands_played,
            "hands_limit": room.hands_limit,
            "hand_completed_at": room.hand_completed_at,
            "hand_results": room.hand_results,
            "match_standings": self.match_standings(room),
            "players": [
                {
                    "id": player.id,
                    "name": player.name,
                    "picture": room.seat_profiles.get(player.id, {}).get("picture"),
                    "coins": player.coins,
                    "folded": (
                        hand_players[player.id].folded
                        if player.id in hand_players
                        else player.eliminated
                    ),
                    "eliminated": player.eliminated,
                    "presence": presence.get(player.id, "online"),
                }
                for player in room.players
            ],
            "spectators": [
                profile.get("display_name", "Player")
                for spectator_id, profile in room.spectators.items()
                if presence.get(f"spectator:{spectator_id}") == "online"
            ],
            "recent_emotes": await self.store.recent_emotes(self._key(room.id)),
        }

    async def public_state(self, room, user_id):
        if room.game is None:
            raise RuntimeError("Teen Patti has not started.")
        player_id = next(
            (
                candidate_id
                for candidate_id, owner_id in room.seat_users.items()
                if owner_id == user_id
            ),
            None,
        )
        player = next(
            (candidate for candidate in room.players if candidate.id == player_id),
            None,
        )
        if player and player.eliminated:
            player = None
        if player and player.id not in {item.id for item in room.game.players}:
            player = None
        state = room.game.public_state(player.id if player else None)
        state["hands_played"] = room.hands_played
        state["hands_limit"] = room.hands_limit
        state["hand_completed_at"] = room.hand_completed_at
        state["hand_results"] = room.hand_results
        state["match_standings"] = self.match_standings(room)
        state["is_spectator"] = player is None
        state["recent_emotes"] = await self.store.recent_emotes(
            self._key(room.id)
        )
        return state

    @staticmethod
    def match_standings(room):
        totals = {
            player.id: {
                "id": player.id,
                "name": player.name,
                "coins": player.coins,
                "top_ups": player.top_ups,
                "top_up_coins": player.top_ups * 20,
                "contributed": 0,
                "payout": 0,
                "eliminated": player.eliminated,
            }
            for player in room.players
        }
        for hand in room.hand_results:
            for result in hand["players"]:
                totals[result["id"]]["contributed"] += result["contributed"]
                totals[result["id"]]["payout"] += result["payout"]
        standings = []
        for result in totals.values():
            result["net"] = result["payout"] - result["contributed"]
            result["lost"] = max(0, result["contributed"] - result["payout"])
            standings.append(result)
        standings.sort(key=lambda result: (result["net"], result["coins"]), reverse=True)
        return standings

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
