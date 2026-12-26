import secrets
import time
from dataclasses import dataclass, field

from ..config import ROOM_TTL_SECONDS, TEEN_PATTI_TURN_SECONDS
import random

from ..bot_identities import bot_identity
from ..bot_strategies import teen_patti_auto_action, teen_patti_decide, think_seconds
from ..matchmaking import (
    bot_reaction,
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
from ..teen_patti import (
    ANTE,
    MAX_PLAYERS,
    STARTING_COINS,
    TeenPattiGame,
    TeenPattiPlayer,
)

ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
AUTO_NEXT_HAND_SECONDS = 9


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
    bot_players: set[str] = field(default_factory=set)
    matchmaking: bool = False
    matchmaking_deadline: float | None = None
    turn_deadline: float | None = None
    matchmaking_started_at: float | None = None
    bot_arrivals: list[float] = field(default_factory=list)
    bot_act_at: float | None = None
    turn_key: tuple | None = None
    missed_turns: dict[str, int] = field(default_factory=dict)
    auto_kicked_users: set[str] = field(default_factory=set)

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
        if user_id in getattr(room, "auto_kicked_users", set()):
            raise PermissionError(
                "You were removed from this quick match after missing three turns."
            )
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
        room = await self.get(room_id)
        await self.apply_timeout(room)
        if user_id in room.spectators:
            await self.store.touch_presence(
                key,
                f"spectator:{user_id}",
            )
            return room, None
        player = self.player_for_user(room, user_id)
        await self.store.touch_presence(key, player.id)
        return room, player

    def _sync_clock(self, room, now=None):
        """Reset the 25-second clock whenever the table state moves on."""
        if room.game is None or room.status != "playing":
            room.turn_key = None
            room.turn_deadline = None
            room.bot_act_at = None
            return
        now = time.time() if now is None else now
        key = (room.hands_played, len(room.game.event_log), room.game.status)
        if key != getattr(room, "turn_key", None) or getattr(room, "turn_deadline", None) is None:
            room.turn_key = key
            room.turn_deadline = now + TEEN_PATTI_TURN_SECONDS
            room.bot_act_at = None

    def _actor(self, room):
        game = room.game
        if game.pending_show is not None:
            target_id = game.pending_show["target_id"]
            return next((item for item in game.players if item.id == target_id), None)
        return game.current_player

    async def apply_timeout(self, room):
        now = time.time()
        if not room.game and getattr(room, "matchmaking", False):
            if self._sync_search(room):
                await self.save(room)
            return

        if (
            getattr(room, "matchmaking", False)
            and room.status == "hand_complete"
            and room.hand_completed_at
            and now - room.hand_completed_at >= AUTO_NEXT_HAND_SECONDS
        ):
            async with self.store.room_lock(self._key(room.id)):
                if room.status == "hand_complete":
                    self._advance_after_hand(room)
                    self._sync_clock(room)
                    await self.save(room)
            return

        if room.game is None or room.status != "playing":
            return

        self._sync_clock(room, now)
        actor = self._actor(room)
        if actor is None:
            return
        bots = getattr(room, "bot_players", set())
        if actor.id in bots:
            if getattr(room, "bot_act_at", None) is None:
                skill = room.seat_profiles.get(actor.id, {}).get("skill", "balanced")
                room.bot_act_at = now + think_seconds(random)
            if now < room.bot_act_at:
                return
            await self.run_bot_turn(room, actor)
            return

        if now < room.turn_deadline:
            return
        if getattr(room, "matchmaking", False):
            missed_turns = record_missed_turn(room, actor.id)
            if missed_turns >= MISSED_TURN_LIMIT:
                hand_over_to_bot(room, actor.id)
                room.game._record(
                    {
                        "type": "missed_turn_takeover",
                        "player_id": actor.id,
                        "missed_turns": missed_turns,
                    }
                )
                await announce_auto_takeover(
                    self.store,
                    self._key(room.id),
                    actor.id,
                )
                self._sync_clock(room)
                await self.save(room)
                return

        action = teen_patti_auto_action(room.game, actor)
        if action is None:
            room.turn_deadline = now + TEEN_PATTI_TURN_SECONDS
            return
        try:
            room.game.act(actor.id, action)
        except (ValueError, RuntimeError):
            try:
                room.game.act(actor.id, "fold")
            except (ValueError, RuntimeError):
                room.turn_deadline = now + TEEN_PATTI_TURN_SECONDS
                return
        if room.game.status == "finished":
            self._finish_hand(room)
        self._sync_clock(room)
        await self.save(room)

    async def run_bot_turn(self, room, actor=None):
        if room.game is None or room.status != "playing":
            return
        game = room.game
        player = actor or self._actor(room)
        if player is None or player.id not in getattr(room, "bot_players", set()) or player.folded:
            return
        skill = room.seat_profiles.get(player.id, {}).get("skill", "balanced")
        action = teen_patti_decide(game, player, skill, random)
        done = None
        for candidate in (action, "chaal", "accept_show", "fold"):
            if candidate is None:
                continue
            try:
                game.act(player.id, candidate)
                done = candidate
                break
            except (ValueError, RuntimeError):
                continue
        if game.status == "finished":
            self._finish_hand(room)
        self._sync_clock(room)
        await self.save(room)
        await self._bot_chatter(room, player, done)

    async def _bot_chatter(self, room, player, action):
        game = room.game
        mood = None
        if game.status == "finished":
            if game.winner_id == player.id and random.random() < 0.55:
                mood = "win"
            elif any(item.id in room.bot_players and item.id != game.winner_id for item in game.players) and random.random() < 0.3:
                loser = next(item for item in game.players if item.id in room.bot_players and item.id != game.winner_id)
                player = loser
                mood = "lose"
        elif action == "double" and random.random() < 0.3:
            mood = "win"
        elif action == "fold" and random.random() < 0.12:
            mood = "lose"
        elif random.random() < 0.04:
            mood = "idle"
        if mood:
            await self.store.publish_emote(
                self._key(room.id), bot_reaction(mood, player.id, player.name, random)
            )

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

    async def _lobby_alive(self, room):
        presence = await self.store.room_presence(self._key(room.id))
        bots = getattr(room, "bot_players", set())
        return any(
            presence.get(player.id, "online") != "left"
            for player in room.players
            if player.id not in bots
        )

    async def quick_match(self, user_id, player_name, profile=None, hands=5):
        if type(hands) is not int or hands not in (3, 5, 10):
            raise ValueError("Choose a match length of 3, 5, or 10 hands.")
        async with self.store.room_lock("matchmaking:teen-patti"):
            now = time.time()
            candidate = None
            for room in list(getattr(self.store, "data", {}).values()):
                if not isinstance(room, TeenPattiRoom) or not room.matchmaking or room.game is not None:
                    continue
                if user_id in room.seat_users.values():
                    return room, self.player_for_user(room, user_id)
                if (
                    candidate is None
                    and room.hands_limit == hands
                    and now < (room.matchmaking_deadline or 0)
                    and human_count(room) < MAX_PLAYERS
                    and await self._lobby_alive(room)
                ):
                    candidate = room

            if candidate is None:
                room, player = await self.create(user_id, player_name, profile)
                room.hands_limit = hands
                open_search(room, now)
                await self.save(room)
                return room, player

            room = candidate
            name = player_name.strip()
            if any(item.name.casefold() == name.casefold() for item in room.players):
                name = f"{name[:26]}_{secrets.randbelow(90) + 10}"
            player = TeenPattiPlayer(secrets.token_urlsafe(12), name)
            room.players.append(player)
            room.seat_users[player.id] = user_id
            room.seat_profiles[player.id] = profile or {}
            extend_for_human(room, now)
            await self.save(room)
            await self.store.touch_presence(self._key(room.id), player.id)
            return room, player

    def _add_bot(self, room):
        identity = bot_identity(
            seed=f"{room.id}:{secrets.token_hex(3)}",
            taken=[item.name for item in room.players],
        )
        bot = TeenPattiPlayer(
            secrets.token_urlsafe(12), identity["name"], is_bot=True, picture=identity["picture"]
        )
        room.players.append(bot)
        room.bot_players.add(bot.id)
        room.seat_profiles[bot.id] = identity
        return bot

    def _sync_search(self, room):
        if room.game is not None or not getattr(room, "matchmaking", False):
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
            random.shuffle(room.players)
            self._begin_match(room, room.hands_limit)
            room.matchmaking_deadline = None
            self._sync_clock(room)
            changed = True
        return changed

    async def leave_lobby(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            player = self.player_for_user(room, user_id)
            await self.store.mark_left(key, player.id)
            if room.game is None and getattr(room, "matchmaking", False):
                room.players.remove(player)
                room.seat_users.pop(player.id, None)
                room.seat_profiles.pop(player.id, None)
                if human_count(room) == 0:
                    room.players.clear()
                    room.bot_players.clear()
                    room.matchmaking = False
                await self.save(room)
            return {"left": True}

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
            if getattr(room, "matchmaking", False):
                raise PermissionError("Quick match tables start automatically.")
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
            if room.creator_id != user_id and not getattr(room, "matchmaking", False):
                raise PermissionError("Only the room host can start the next hand.")
            if room.status != "hand_complete":
                raise RuntimeError("The previous hand is not complete.")
            self._advance_after_hand(room)
            self._sync_clock(room)
            await self.save(room)
            return room

    async def rematch(self, room_id, user_id, hands=5):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            self.player_for_user(room, user_id)
            if room.creator_id != user_id and not getattr(room, "matchmaking", False):
                raise PermissionError("Only the room host can start a rematch.")
            if room.status != "finished":
                raise RuntimeError("The current match is not complete.")
            for player in room.players:
                player.coins = STARTING_COINS
                player.cards = ()
                player.seen = False
                player.folded = False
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
        self._start_hand(room, room.players)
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
            reset_missed_turns(room, player.id)
            if room.game.status == "finished":
                self._finish_hand(room)
            self._sync_clock(room)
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
            "is_host": (
                own_player is not None
                and not getattr(room, "matchmaking", False)
                and room.creator_id == user_id
            ),
            **lobby_fields(room, MAX_PLAYERS),
            "auto_next_hand_at": (
                room.hand_completed_at + AUTO_NEXT_HAND_SECONDS
                if getattr(room, "matchmaking", False) and room.hand_completed_at
                else None
            ),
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
                    "city": room.seat_profiles.get(player.id, {}).get("city"),
                    "is_bot": player.id in getattr(room, "bot_players", set()),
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
        for item in state.get("players", []):
            item["is_bot"] = item["id"] in getattr(room, "bot_players", set())
            item["city"] = room.seat_profiles.get(item["id"], {}).get("city")
        state["is_spectator"] = player is None
        state["matchmaking"] = bool(getattr(room, "matchmaking", False))
        state["turn_limit_seconds"] = TEEN_PATTI_TURN_SECONDS
        state["turn_seconds_left"] = (
            max(0, int(room.turn_deadline - time.time() + 0.999))
            if room.status == "playing" and getattr(room, "turn_deadline", None)
            else None
        )
        state["auto_next_hand_at"] = (
            room.hand_completed_at + AUTO_NEXT_HAND_SECONDS
            if getattr(room, "matchmaking", False) and room.hand_completed_at
            else None
        )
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
