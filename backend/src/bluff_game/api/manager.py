import random
import secrets
import time
from dataclasses import dataclass, field

from ..config import ROOM_TTL_SECONDS, TURN_SECONDS
from ..game import BluffGame, ChallengeResult, GameStatus
from ..player import Player
from ..card import Rank
from ..bot_identities import bot_identity
from ..bot_strategies import bluff_decide, think_seconds
from ..matchmaking import (
    bot_reaction,
    extend_for_human,
    human_count,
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

ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


@dataclass
class Room:
    id: str
    players: list[Player]
    creator_id: str
    game: BluffGame | None = None
    paused: bool = False
    paused_by: str | None = None
    turn_deadline: float | None = None
    paused_seconds_left: int | None = None
    started_at: float = 0
    history_saved: bool = False
    seat_users: dict[str, str] = field(default_factory=dict)
    seat_profiles: dict[str, dict] = field(default_factory=dict)
    spectators: dict[str, dict] = field(default_factory=dict)
    deck_count: int = 1
    matchmaking: bool = False
    matchmaking_deadline: float | None = None
    bot_players: set[str] = field(default_factory=set)
    matchmaking_started_at: float | None = None
    bot_arrivals: list[float] = field(default_factory=list)
    bot_act_at: float | None = None
    missed_turns: dict[str, int] = field(default_factory=dict)
    auto_kicked_users: set[str] = field(default_factory=set)

    @property
    def status(self):
        return self.game.status.value if self.game else GameStatus.WAITING.value


class Manager:
    def __init__(self, store, history):
        self.store = store
        self.history = history

    async def save(self, room):
        await self.store.set(room.id, room, ROOM_TTL_SECONDS)

    async def get(self, gid):
        room = await self.store.get(gid.upper())
        if not room:
            raise KeyError("Game not found.")
        return room

    async def get_for_user(self, gid, user_id):
        room = await self.get(gid)
        player = self.player_for_user(room, user_id)
        await self.apply_timeout(room)
        player = self.player_for_user(room, user_id)
        await self.store.touch_presence(room.id, player.id)
        return room

    async def get_for_room_user(self, gid, user_id):
        room = await self.get(gid)
        if user_id in getattr(room, "spectators", {}):
            await self.apply_timeout(room)
            await self.store.touch_presence(room.id, f"spectator:{user_id}")
            return room, None
        player = self.player_for_user(room, user_id)
        await self.apply_timeout(room)
        player = self.player_for_user(room, user_id)
        await self.store.touch_presence(room.id, player.id)
        return room, player

    def player_for_user(self, room, user_id):
        if user_id in getattr(room, "auto_kicked_users", set()):
            raise PermissionError(
                "You were removed from this quick match after missing three turns."
            )
        seat_users = getattr(room, "seat_users", {})
        player_id = next(
            (pid for pid, uid in seat_users.items() if uid == user_id),
            None,
        )
        player = next(
            (item for item in room.players if item.id == player_id),
            None,
        )
        if player is None:
            raise PermissionError("You are not a member of this room.")
        if room.game and player_id in room.game.forfeited_players:
            raise PermissionError("You were removed from this game by the host.")
        return player

    async def create(self, name, user_id, profile=None, deck_count=1):
        name = name.strip()
        if not name:
            raise ValueError("Player name cannot be empty.")
        if type(deck_count) is not int or not 1 <= deck_count <= 3:
            raise ValueError("The number of decks must be between 1 and 3.")
        room_id = "".join(secrets.choice(ROOM_ALPHABET) for _ in range(5))
        player = Player(secrets.token_urlsafe(12), name)
        room = Room(
            room_id,
            [player],
            user_id,
            deck_count=deck_count,
            seat_users={player.id: user_id},
            seat_profiles={player.id: profile or {}},
        )
        await self.save(room)
        await self.store.touch_presence(room.id, player.id)
        return room, player

    async def join(self, gid, name, user_id, profile=None):
        async with self.store.room_lock(gid.upper()):
            room = await self.get(gid)
            name = name.strip()
            if not name:
                raise ValueError("Player name cannot be empty.")
            if not hasattr(room, "seat_users"):
                raise RuntimeError("This legacy room cannot be joined after sign-in was added.")
            if room.game:
                raise RuntimeError("Game already started.")
            if user_id in getattr(room, "spectators", {}):
                raise ValueError("Leave spectator mode before joining as a player.")
            if len(room.players) >= 8:
                raise ValueError("Room is full.")
            if user_id in room.seat_users.values():
                raise ValueError("You already have a seat in this room.")
            if any(player.name.casefold() == name.casefold() for player in room.players):
                raise ValueError("Name already used.")
            player = Player(secrets.token_urlsafe(12), name)
            room.players.append(player)
            room.seat_users[player.id] = user_id
            if not hasattr(room, "seat_profiles"):
                room.seat_profiles = {}
            room.seat_profiles[player.id] = profile or {}
            await self.save(room)
            await self.store.touch_presence(room.id, player.id)
            return player

    async def spectate(self, gid, user_id, profile=None):
        async with self.store.room_lock(gid.upper()):
            room = await self.get(gid)
            if any(uid == user_id for uid in getattr(room, "seat_users", {}).values()):
                raise ValueError("You already have a player seat in this room.")
            room.spectators[user_id] = profile or {}
            await self.save(room)
            await self.store.touch_presence(room.id, f"spectator:{user_id}")
            return room

    async def kick(self, gid, player_id, host_user_id):
        async with self.store.room_lock(gid.upper()):
            room = await self.get(gid)
            self.player_for_user(room, host_user_id)
            if getattr(room, "matchmaking", False):
                raise PermissionError("Quick match tables have no host. Everyone plays on equal footing.")
            if room.creator_id != host_user_id:
                raise PermissionError("Only the room host can remove players.")
            target = next((item for item in room.players if item.id == player_id), None)
            if target is None:
                raise KeyError("Player not found.")
            if room.seat_users.get(player_id) == host_user_id:
                raise ValueError("The host cannot remove themselves.")

            if room.game is None:
                room.players.remove(target)
                room.seat_users.pop(player_id, None)
                room.seat_profiles.pop(player_id, None)
            else:
                room.game.forfeit(player_id)
                if room.game.status == GameStatus.FINISHED:
                    self.history.save(room)
                else:
                    self.reset_timer(room)

            await self.store.mark_left(room.id, player_id)
            await self.store.publish_emote(
                room.id,
                {
                    "player_id": player_id,
                    "kind": "system",
                    "system_event": "kick",
                    "created_at": time.time(),
                },
            )
            await self.save(room)
            return room

    async def remove_spectator(self, gid, user_id):
        async with self.store.room_lock(gid.upper()):
            room = await self.get(gid)
            if getattr(room, "spectators", {}).pop(user_id, None) is None:
                raise PermissionError("You are not spectating this room.")
            await self.store.mark_left(room.id, f"spectator:{user_id}")
            await self.save(room)

    async def leave(self, room, player_id, user_id):
        self.player_for_user(room, user_id)
        await self.store.mark_left(room.id, player_id)
        if room.game is None and getattr(room, "matchmaking", False):
            async with self.store.room_lock(room.id):
                leaving = next((item for item in room.players if item.id == player_id), None)
                if leaving is not None:
                    room.players.remove(leaving)
                    room.seat_users.pop(player_id, None)
                    room.seat_profiles.pop(player_id, None)
                if human_count(room) == 0:
                    for bot_id in list(room.bot_players):
                        bot = next((item for item in room.players if item.id == bot_id), None)
                        if bot is not None:
                            room.players.remove(bot)
                    room.bot_players.clear()
                    room.matchmaking = False
                await self.save(room)
            return
        await self.store.publish_emote(
            room.id,
            {
                "player_id": player_id,
                "kind": "system",
                "system_event": "leave",
                "created_at": time.time(),
            },
        )

    async def _lobby_alive(self, room):
        presence = await self.store.room_presence(room.id)
        bots = getattr(room, "bot_players", set())
        return any(
            presence.get(player.id, "online") != "left"
            for player in room.players
            if player.id not in bots
        )

    async def quick_match(self, name, user_id, profile=None, deck_count=1):
        async with self.store.room_lock("matchmaking:bluff"):
            now = time.time()
            candidate = None
            for room in list(getattr(self.store, "data", {}).values()):
                if not isinstance(room, Room) or not room.matchmaking or room.game is not None:
                    continue
                if user_id in room.seat_users.values():
                    return room, self.player_for_user(room, user_id)
                if (
                    candidate is None
                    and now < (room.matchmaking_deadline or 0)
                    and human_count(room) < 8
                    and await self._lobby_alive(room)
                ):
                    candidate = room

            if candidate is None:
                room, player = await self.create(name, user_id, profile, deck_count)
                open_search(room, now)
                await self.save(room)
                return room, player

            room = candidate
            name = name.strip()
            if any(item.name.casefold() == name.casefold() for item in room.players):
                name = f"{name[:26]}_{secrets.randbelow(90) + 10}"
            player = Player(secrets.token_urlsafe(12), name)
            room.players.append(player)
            room.seat_users[player.id] = user_id
            room.seat_profiles[player.id] = profile or {}
            extend_for_human(room, now)
            await self.save(room)
            await self.store.touch_presence(room.id, player.id)
            return room, player

    def _add_bot(self, room):
        identity = bot_identity(
            seed=f"{room.id}:{secrets.token_hex(3)}",
            taken=[item.name for item in room.players],
        )
        bot = Player(secrets.token_urlsafe(12), identity["name"], is_bot=True, picture=identity["picture"])
        room.players.append(bot)
        room.bot_players.add(bot.id)
        room.seat_profiles[bot.id] = identity
        return bot

    def _sync_search(self, room):
        """Advance a hostless quick-match lobby: bots drift in, then the game starts."""
        if room.game is not None or not getattr(room, "matchmaking", False):
            return False
        wanted, target, closed = search_plan(room, 8)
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
            self._start_quick_match(room)
            changed = True
        return changed

    def _start_quick_match(self, room):
        if room.game is not None:
            return
        if len(room.players) < 2:
            return
        random.shuffle(room.players)
        room.game = BluffGame(room.players, getattr(room, "deck_count", 1))
        room.game.start()
        room.started_at = time.time()
        room.matchmaking_deadline = None
        self.reset_timer(room)

    def _bot_skill(self, room, player):
        return getattr(room, "seat_profiles", {}).get(player.id, {}).get("skill", "balanced")

    def _run_bot_turn(self, room):
        game = room.game
        if game is None or game.status != GameStatus.PLAYING:
            return None
        player = game.current_player
        if player.id not in room.bot_players:
            return None
        skill = self._bot_skill(room, player)
        decision = bluff_decide(game, player, skill, random)
        kind = decision[0]
        try:
            if kind == "challenge":
                return game.challenge(player.id)
            if kind == "skip":
                return game.skip(player.id)
            if kind == "close":
                return game.close_round(player.id)
            _, indices, rank = decision
            return game.play(player.id, indices, rank)
        except (ValueError, RuntimeError, IndexError):
            actions = game.available_actions(player.id)
            if "skip" in actions:
                return game.skip(player.id)
            if "close_round" in actions:
                return game.close_round(player.id)
            rank = game.current_rank or player.hand[0].rank
            return game.play(player.id, [0], rank if game.current_rank is None else None)

    async def _bot_chatter(self, room, result, actor=None):
        """Occasional emotes so bot seats feel alive."""
        bots = {item.id: item for item in room.players if item.id in room.bot_players}
        event = None
        if isinstance(result, ChallengeResult):
            winner_id = result.challenger_id if result.was_bluff else result.challenged_player_id
            loser_id = result.loser_id
            if winner_id in bots and random.random() < 0.45:
                event = bot_reaction("win", winner_id, bots[winner_id].name, random)
            elif loser_id in bots and random.random() < 0.5:
                event = bot_reaction("caught", loser_id, bots[loser_id].name, random)
        elif actor is not None and random.random() < 0.05:
            event = bot_reaction("idle", actor.id, actor.name, random)
        if event:
            await self.store.publish_emote(room.id, event)

    async def start(self, gid, user_id):
        async with self.store.room_lock(gid.upper()):
            room = await self.get(gid)
            self.player_for_user(room, user_id)
            if getattr(room, "matchmaking", False):
                raise PermissionError("Quick match tables start automatically.")
            if room.creator_id != user_id:
                raise PermissionError("Only the room creator can start the game.")
            if room.game:
                return room
            if len(room.players) < 2:
                raise ValueError("At least 2 players are required.")
            room.game = BluffGame(room.players, getattr(room, "deck_count", 1))
            room.game.start()
            room.started_at = time.time()
            self.reset_timer(room)
            await self.save(room)
            return room

    def reset_timer(self, room):
        room.turn_deadline = time.time() + TURN_SECONDS
        room.bot_act_at = None

    async def action_done(self, room, result=None, player_id=None):
        if player_id is not None:
            reset_missed_turns(room, player_id)
        if room.game.status == GameStatus.FINISHED:
            self.history.save(room)
        else:
            self.reset_timer(room)
        await self.save(room)
        if room.bot_players and result is not None:
            await self._bot_chatter(room, result)

    async def apply_timeout(self, room):
        if not room.game and getattr(room, "matchmaking", False):
            if self._sync_search(room):
                await self.save(room)
            return

        if (
            not room.game
            or room.paused
            or room.game.status != GameStatus.PLAYING
            or not room.turn_deadline
        ):
            return

        now = time.time()
        player = room.game.current_player
        if player.id in getattr(room, "bot_players", set()):
            if getattr(room, "bot_act_at", None) is None:
                room.bot_act_at = now + think_seconds(random, self._bot_skill(room, player))
            if now < room.bot_act_at:
                return
            result = self._run_bot_turn(room)
            if room.game.status == GameStatus.FINISHED:
                self.history.save(room)
            else:
                self.reset_timer(room)
            await self.save(room)
            await self._bot_chatter(room, result, actor=player)
            return

        if now < room.turn_deadline:
            return
        player_id = player.id
        if getattr(room, "matchmaking", False):
            missed_turns = record_missed_turn(room, player_id)
            if missed_turns >= MISSED_TURN_LIMIT:
                hand_over_to_bot(room, player_id)
                room.game._record(
                    {
                        "type": "missed_turn_takeover",
                        "player_id": player_id,
                        "missed_turns": missed_turns,
                    }
                )
                await announce_auto_takeover(self.store, room.id, player_id)
                self.reset_timer(room)
                await self.save(room)
                return

        if "close_round" in room.game.available_actions(player_id):
            if getattr(room, "matchmaking", False):
                room.game.close_round(player_id)
                room.game._record({"type": "timeout_close_round", "player_id": player_id})
                self.reset_timer(room)
            else:
                self._pause_after_timeout(room, player_id)
        elif room.game.last_play is not None:
            room.game.skip(player_id)
            room.game._record({"type": "timeout_skip", "player_id": player_id})
            self.reset_timer(room)
        elif getattr(room, "matchmaking", False):
            room.game._advance()
            room.game._record({"type": "timeout_pass", "player_id": player_id})
            self.reset_timer(room)
        else:
            self._pause_after_timeout(room, player_id)

        if room.game.status == GameStatus.FINISHED:
            self.history.save(room)
        await self.save(room)

    def _pause_after_timeout(self, room, player_id):
        room.paused = True
        room.paused_by = "system"
        room.paused_seconds_left = TURN_SECONDS
        room.turn_deadline = None
        room.game._record({"type": "timeout_pause", "player_id": player_id})

    async def pause(self, room, player_id, user_id):
        self.player_for_user(room, user_id)
        if room.game is None:
            raise RuntimeError("The game has not started.")
        if room.paused:
            raise RuntimeError("Game is already paused.")
        room.paused = True
        room.paused_by = player_id
        room.paused_seconds_left = max(
            1,
            int((room.turn_deadline or time.time()) - time.time()),
        )
        room.turn_deadline = None
        room.game._record({"type": "pause", "player_id": player_id})
        await self.save(room)

    async def resume(self, room, player_id, user_id):
        self.player_for_user(room, user_id)
        if room.game is None:
            raise RuntimeError("The game has not started.")
        if not room.paused:
            raise RuntimeError("Game is not paused.")
        presence = await self.store.room_presence(room.id)
        if (
            room.paused_by not in ("system", player_id)
            and room.creator_id != user_id
            and not getattr(room, "matchmaking", False)
            and presence.get(room.paused_by) != "left"
        ):
            raise PermissionError("Only the pausing player or room creator can resume.")
        room.paused = False
        room.paused_by = None
        room.turn_deadline = time.time() + (
            room.paused_seconds_left or TURN_SECONDS
        )
        room.paused_seconds_left = None
        room.game._record({"type": "resume", "player_id": player_id})
        await self.save(room)
