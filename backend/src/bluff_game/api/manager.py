import random
import secrets
import time
from dataclasses import dataclass, field

from ..config import ROOM_TTL_SECONDS, TURN_SECONDS
from ..game import BluffGame, GameStatus
from ..player import Player
from ..card import Rank
from ..bot_identities import bot_identity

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
        await self.store.touch_presence(room.id, player.id)
        return room, player

    def player_for_user(self, room, user_id):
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
        await self.store.publish_emote(
            room.id,
            {
                "player_id": player_id,
                "kind": "system",
                "system_event": "leave",
                "created_at": time.time(),
            },
        )

    async def quick_match(self, name, user_id, profile=None, deck_count=1):
        async with self.store.room_lock("matchmaking:bluff"):
            matching = None
            for room_id, room in list(getattr(self.store, "data", {}).items()):
                if (
                    getattr(room, "matchmaking", False)
                    and room.game is None
                    and room.status == GameStatus.WAITING.value
                    and len(room.players) < 4
                ):
                    matching = room
                    break

            if matching is None:
                matching, player = await self.create(name, user_id, profile, deck_count)
                matching.matchmaking = True
                matching.matchmaking_deadline = time.time() + 5
                identity = bot_identity(seed=matching.id)
                bot = Player(secrets.token_urlsafe(12), identity["name"], is_bot=True, picture=identity["picture"])
                matching.players.append(bot)
                matching.bot_players.add(bot.id)
                matching.seat_profiles[bot.id] = {"display_name": identity["name"], "picture": identity["picture"], "skill": identity["skill"]}
                await self.save(matching)
                await self.store.touch_presence(matching.id, bot.id)
                return matching, player

            if user_id in matching.seat_users.values():
                player = self.player_for_user(matching, user_id)
                return matching, player
            if len(matching.players) >= 8:
                raise ValueError("This matchmaking table is full.")
            if matching.game is not None:
                raise RuntimeError("This matchmaking match has already started.")
            for bot_id in list(getattr(matching, "bot_players", set())):
                bot = next((item for item in matching.players if item.id == bot_id), None)
                if bot is not None:
                    matching.players.remove(bot)
                matching.bot_players.discard(bot_id)
                matching.seat_profiles.pop(bot_id, None)
                await self.store.mark_left(matching.id, bot_id)
            player = Player(secrets.token_urlsafe(12), name.strip())
            matching.players.append(player)
            matching.seat_users[player.id] = user_id
            matching.seat_profiles[player.id] = profile or {}
            await self.save(matching)
            await self.store.touch_presence(matching.id, player.id)
            self._start_quick_match(matching)
            await self.save(matching)
            return matching, player

    def _start_quick_match(self, room):
        if room.game is not None:
            return
        if len(room.players) < 2:
            return
        room.game = BluffGame(room.players, getattr(room, "deck_count", 1))
        room.game.start()
        room.started_at = time.time()
        room.matchmaking_deadline = None
        self.reset_timer(room)

    def _run_bot_turn(self, room):
        game = room.game
        if game is None or game.status != GameStatus.PLAYING:
            return
        player = game.current_player
        if player.id not in room.bot_players:
            return

        actions = game.available_actions(player.id)
        skill = getattr(room, "seat_profiles", {}).get(player.id, {}).get("skill", "balanced")
        close_bias = {"cautious": 0.10, "balanced": 0.22, "bold": 0.34, "calculated": 0.18}[skill]
        if "close_round" in actions and random.random() < close_bias:
            game.close_round(player.id)
            return

        if game.last_play is not None and "challenge" in actions:
            pile_risk = len(game.pile)
            latest_count = len(game.last_play.cards)
            hand_pressure = max(0, 8 - len(player.hand))
            bluff_chance = min(
                0.62,
                0.08 + pile_risk * 0.018 + latest_count * 0.04 + hand_pressure * 0.025,
            )
            if skill == "cautious":
                bluff_chance *= 0.45
            elif skill == "bold":
                bluff_chance *= 1.35
            elif skill == "calculated":
                bluff_chance *= 1.1

            if random.random() < bluff_chance:
                game.challenge(player.id)
                return
            skip_bias = {"cautious": 0.58, "balanced": 0.42, "bold": 0.24, "calculated": 0.35}[skill]
            if random.random() < skip_bias:
                game.skip(player.id)
                return

        indices = list(range(len(player.hand)))
        if not indices:
            return
        rank = game.current_rank
        if rank is None:
            counts = {}
            for card in player.hand:
                counts[card.rank] = counts.get(card.rank, 0) + 1
            rank = max(
                counts,
                key=lambda item: (
                    counts[item] * (1.25 if skill == "calculated" else 1),
                    -list(counts).index(item) if list(counts).index(item) < len(counts) else 0,
                    random.random(),
                ),
            )
            game_rank = rank
        else:
            game_rank = rank

        matching = [index for index, card in enumerate(player.hand) if card.rank == game_rank]
        bluffing = [index for index, card in enumerate(player.hand) if card.rank != game_rank]
        max_count = 3 if len(player.hand) <= 4 else 2
        count = min(len(player.hand), random.randint(1, max_count))
        chosen = matching[:count]

        if len(chosen) < count:
            bluff_bias = {"cautious": 0.10, "balanced": 0.24, "bold": 0.43, "calculated": 0.18}[skill]
            if random.random() < bluff_bias:
                chosen.extend(bluffing[:count - len(chosen)])
            else:
                chosen.extend([index for index in indices if index not in chosen][:count - len(chosen)])
        game.play(player.id, chosen[:count], rank if game.current_rank is None else None)

    async def start(self, gid, user_id):
        async with self.store.room_lock(gid.upper()):
            room = await self.get(gid)
            self.player_for_user(room, user_id)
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

    async def action_done(self, room):
        if room.game.status == GameStatus.FINISHED:
            self.history.save(room)
        else:
            if (
                getattr(room, "bot_players", set())
                and room.game.status == GameStatus.PLAYING
                and room.game.current_player.id in room.bot_players
            ):
                room.turn_deadline = time.time() + 1.5
            else:
                self.reset_timer(room)
        await self.save(room)

    async def apply_timeout(self, room):
        if (
            not room.game
            and getattr(room, "matchmaking", False)
            and getattr(room, "matchmaking_deadline", None) is not None
            and time.time() >= room.matchmaking_deadline
        ):
            if not getattr(room, "bot_players", set()) and len(room.players) < 2:
                identity = bot_identity(seed=room.id)
                bot = Player(secrets.token_urlsafe(12), identity["name"], is_bot=True, picture=identity["picture"])
                room.players.append(bot)
                room.bot_players.add(bot.id)
                room.seat_profiles[bot.id] = {"display_name": identity["name"], "picture": identity["picture"], "skill": identity["skill"]}
            self._start_quick_match(room)
            await self.save(room)
            return

        if (
            not room.game
            or room.paused
            or room.game.status != GameStatus.PLAYING
            or not room.turn_deadline
            or time.time() < room.turn_deadline
        ):
            return

        player_id = room.game.current_player.id
        if player_id in getattr(room, "bot_players", set()):
            self._run_bot_turn(room)
            if room.game.status == GameStatus.FINISHED:
                self.history.save(room)
            else:
                self.reset_timer(room)
            await self.save(room)
            return
        if "close_round" in room.game.available_actions(player_id):
            self._pause_after_timeout(room, player_id)
        elif room.game.last_play is not None:
            room.game.skip(player_id)
            room.game._record({"type": "timeout_skip", "player_id": player_id})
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
