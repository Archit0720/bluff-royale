import random
import secrets
import time
from dataclasses import dataclass, field

from ..bot_identities import bot_identity
from ..bot_strategies import seep_bid, seep_decide, think_seconds
from ..config import ROOM_TTL_SECONDS, SEEP_TURN_SECONDS
from ..matchmaking import (
    bot_reaction,
    extend_for_human,
    human_count,
    lobby_fields,
    open_search,
)
from .missed_turns import (
    MISSED_TURN_LIMIT,
    announce_auto_takeover,
    hand_over_to_bot,
    record_missed_turn,
    reset_missed_turns,
)
from ..seep import SeepGame, SeepPlayer

ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
AUTO_NEXT_DEAL_SECONDS = 9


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
    matchmaking: bool = False
    matchmaking_started_at: float | None = None
    matchmaking_deadline: float | None = None
    bot_players: set[str] = field(default_factory=set)
    bot_arrivals: list[float] = field(default_factory=list)
    missed_turns: dict[str, int] = field(default_factory=dict)
    auto_kicked_users: set[str] = field(default_factory=set)
    matchmaking_mode: str = "2v2"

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
        if user_id in getattr(room, "auto_kicked_users", set()):
            raise PermissionError(
                "You were removed from this quick match after missing three turns."
            )
        player_id = next(
            (pid for pid, owner_id in room.seat_users.items() if owner_id == user_id),
            None,
        )
        player = next((item for item in room.players if item.id == player_id), None)
        if player is None:
            raise PermissionError("You are not a player at this Seep table.")
        return player

    # ------------------------------------------------------------ quick match

    def _seep_plan(self, room, now=None):
        """-> (mode, bots wanted now, final bots, window closed)."""
        now = time.time() if now is None else now
        humans = human_count(room)
        mode = getattr(room, "matchmaking_mode", "2v2")
        seats = 2 if mode == "1v1" else 4
        target = max(0, seats - humans)
        deadline = room.matchmaking_deadline or now
        if humans >= seats or now >= deadline:
            return mode, target, target, True
        arrived = sum(1 for stamp in room.bot_arrivals if stamp <= now)
        return mode, min(target, arrived), target, False

    def _add_bot(self, room):
        identity = bot_identity(
            seed=f"{room.id}:{secrets.token_hex(3)}",
            taken=[item.name for item in room.players],
        )
        bot = SeepPlayer(secrets.token_urlsafe(12), identity["name"])
        room.players.append(bot)
        room.bot_players.add(bot.id)
        room.seat_profiles[bot.id] = identity
        return bot

    def _seat_order(self, room, mode):
        humans = [item for item in room.players if item.id not in room.bot_players]
        bots = [item for item in room.players if item.id in room.bot_players]
        if mode == "1v1":
            seats = humans[:2] + bots[:2 - len(humans)]
            random.shuffle(seats)
            return seats
        # Partners occupy opposite seats (0/2 and 1/3); humans are paired first.
        slots = [None] * 4
        for seat, human in zip((0, 2, 1, 3), humans):
            slots[seat] = human
        for bot in bots:
            slots[slots.index(None)] = bot
        if random.random() < 0.5:
            slots = slots[1:] + slots[:1]
        return slots

    def _sync_search(self, room):
        if room.game is not None or not room.matchmaking:
            return False
        mode, wanted, target, closed = self._seep_plan(room)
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
        if closed:
            expected = 2 if mode == "1v1" else 4
            if len(room.players) == expected:
                room.players = self._seat_order(room, mode)
                room.mode = mode
                room.started_at = time.time()
                room.matchmaking_deadline = None
                room.game = SeepGame(room.players, mode, turn_seconds=SEEP_TURN_SECONDS)
                room.game.start()
                changed = True
        return changed

    async def _lobby_alive(self, room):
        presence = await self.store.room_presence(self._key(room.id))
        return any(
            presence.get(player.id, "online") != "left"
            for player in room.players
            if player.id not in room.bot_players
        )

    async def quick_match(self, user_id, player_name, profile=None, mode="2v2"):
        if mode not in ("1v1", "2v2"):
            raise ValueError("Choose either 1v1 or 2v2.")
        async with self.store.room_lock("matchmaking:seep"):
            now = time.time()
            candidate = None
            for room in list(getattr(self.store, "data", {}).values()):
                if not isinstance(room, SeepRoom) or not room.matchmaking or room.game is not None:
                    continue
                if user_id in room.seat_users.values():
                    return room, self.player_for_user(room, user_id)
                if (
                    candidate is None
                    and getattr(room, "matchmaking_mode", "2v2") == mode
                    and now < (room.matchmaking_deadline or 0)
                    and human_count(room) < (2 if mode == "1v1" else 4)
                    and await self._lobby_alive(room)
                ):
                    candidate = room

            if candidate is None:
                room, player = await self.create(user_id, player_name, profile)
                room.matchmaking_mode = mode
                open_search(room, now)
                await self.save(room)
                return room, player

            room = candidate
            name = player_name.strip()
            if any(item.name.casefold() == name.casefold() for item in room.players):
                name = f"{name[:26]}_{secrets.randbelow(90) + 10}"
            player = SeepPlayer(secrets.token_urlsafe(12), name)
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
            if room.game is None and room.matchmaking:
                room.players.remove(player)
                room.seat_users.pop(player.id, None)
                room.seat_profiles.pop(player.id, None)
                if human_count(room) == 0:
                    room.players.clear()
                    room.bot_players.clear()
                    room.matchmaking = False
                await self.save(room)
            return {"left": True}

    # ---------------------------------------------------------------- clock

    async def _tick(self, room):
        """Run quick-match search, bot moves and expired human turns."""
        if room.game is None:
            if room.matchmaking and self._sync_search(room):
                await self.save(room)
            return
        game = room.game
        now = time.time()
        changed = False
        prior_baazi = game.baazi_number
        if game.status in ("bidding", "opening", "playing"):
            current = game.current_player
            if current.id in room.bot_players:
                skill = room.seat_profiles.get(current.id, {}).get("skill", "balanced")
                rng = random.Random(f"{room.id}:{game.hand_number}:{len(game.event_log)}:{game.move_seq}")
                if now - game.turn_started_at >= think_seconds(rng):
                    changed = self._bot_move(room, current, skill, rng)
                    if changed:
                        await self._bot_chatter(room, current, skill, rng)
            elif room.matchmaking and game.turn_expired(now):
                missed_turns = record_missed_turn(room, current.id)
                if missed_turns >= MISSED_TURN_LIMIT:
                    hand_over_to_bot(room, current.id)
                    game._record(
                        "missed_turn_takeover",
                        player_id=current.id,
                        missed_turns=missed_turns,
                    )
                    await announce_auto_takeover(
                        self.store,
                        self._key(room.id),
                        current.id,
                    )
                    changed = True
                else:
                    changed = game.auto_play_if_expired(now)
            elif game.auto_play_if_expired():
                changed = True
        elif game.status in ("hand_complete", "baazi_complete"):
            self._save_completed_baazi(room)
            changed = self._auto_dealer_votes(room, bots_only=True)
            if (
                not changed
                and room.matchmaking
                and game.dealer_selection_kind
                and now - game.dealer_selection_started_at >= AUTO_NEXT_DEAL_SECONDS
            ):
                changed = self._auto_dealer_votes(room, bots_only=False)
        if game.baazi_number != prior_baazi:
            room.started_at = time.time()
            room.history_saved = False
        if changed:
            self._save_completed_baazi(room)
            await self.save(room)

    def _auto_dealer_votes(self, room, bots_only):
        game = room.game
        selection = game.dealer_selection_kind
        if not selection:
            return False
        missing_teams = [
            team for team in game.dealer_selection_teams
            if game.dealer_votes.get(team) is None
        ]
        if bots_only:
            missing_teams = [
                team for team in missing_teams
                if all(
                    player.id in room.bot_players
                    for index, player in enumerate(room.players)
                    if game._team(index) == team
                )
            ]
        if not missing_teams:
            return False

        shared_vote = None
        if selection == "mutual":
            shared_vote = next(
                (vote for vote in game.dealer_votes.values() if vote is not None),
                None,
            )
            if shared_vote is None and len(missing_teams) == len(game.dealer_selection_teams):
                shared_vote = random.choice(room.players).id
        for team in missing_teams:
            if selection == "mutual":
                player_id = shared_vote or random.choice(room.players).id
            else:
                candidates = [
                    player for index, player in enumerate(room.players)
                    if game._team(index) == team
                ]
                player_id = random.choice(candidates).id
            game.submit_dealer_vote(team, player_id)
        return True

    def _save_completed_baazi(self, room):
        if (
            room.game.status == "baazi_complete"
            and not room.history_saved
            and self.history is not None
        ):
            self.history.save_seep_match(room)
            room.history_saved = True

    def _bot_move(self, room, player, skill, rng):
        game = room.game
        try:
            if game.status == "bidding":
                game.bid(player.id, seep_bid(game, player, skill, rng))
                return True
            move = seep_decide(game, player, skill, rng)
            if move is None:
                game.auto_play()
                return True
            action, card, ids, house_value = move
            game.act(player.id, action, card, ids, house_value)
            return True
        except (ValueError, RuntimeError, PermissionError):
            try:
                game.auto_play()
                return True
            except (ValueError, RuntimeError, PermissionError):
                return False

    async def _bot_chatter(self, room, player, skill, rng):
        game = room.game
        mood = None
        if game.last_move and game.last_move.get("kind") == "capture" and rng.random() < 0.12:
            mood = "win"
        elif game.status == "hand_complete" and rng.random() < 0.4:
            mood = "win" if rng.random() < 0.5 else "lose"
        elif rng.random() < 0.03:
            mood = "idle"
        if mood:
            await self.store.publish_emote(
                self._key(room.id), bot_reaction(mood, player.id, player.name, rng)
            )

    async def get_for_user(self, room_id, user_id):
        room, player = await self.get_for_room_user(room_id, user_id)
        if player is None:
            raise PermissionError("You are spectating this Seep table.")
        return room, player

    async def get_for_room_user(self, room_id, user_id):
        room = await self.get(room_id)
        key = self._key(room.id)
        await self._tick(room)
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
            if room.matchmaking:
                raise PermissionError("Quick match tables start automatically.")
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
            reset_missed_turns(room, player.id)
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
            reset_missed_turns(room, player.id)
            self._save_completed_baazi(room)
            await self.save(room)
            return room

    async def next_deal(self, room_id, user_id, dealer_player_id=None):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            player = self.player_for_user(room, user_id)
            if room.game is None:
                raise RuntimeError("The Seep match has not started.")
            game = room.game
            self._save_completed_baazi(room)
            if dealer_player_id is None:
                player_index = next(
                    index for index, item in enumerate(room.players)
                    if item.id == player.id
                )
                if game.dealer_selection_kind == "mutual":
                    dealer_player_id = player.id
                else:
                    team = game._team(player_index)
                    candidates = [
                        item.id for index, item in enumerate(room.players)
                        if game._team(index) == team
                    ]
                    if len(candidates) != 1:
                        raise ValueError("Choose the player who will deal the next hand.")
                    dealer_player_id = candidates[0]
            prior_baazi = game.baazi_number
            player_index = next(
                index for index, item in enumerate(room.players)
                if item.id == player.id
            )
            started = game.submit_dealer_vote(
                game._team(player_index),
                dealer_player_id,
            )
            if started and game.baazi_number != prior_baazi:
                room.started_at = time.time()
                room.history_saved = False
            await self.save(room)
            return room

    async def rematch(self, room_id, user_id):
        key = self._key(room_id)
        async with self.store.room_lock(key):
            room = await self.get(room_id)
            self.player_for_user(room, user_id)
            if room.creator_id != user_id and not room.matchmaking:
                raise PermissionError("Only the host can start a rematch.")
            if room.game is None or room.game.status not in ("baazi_complete", "finished"):
                raise RuntimeError("A rematch is available once a Baazi has finished.")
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
            "is_host": room.creator_id == user_id and not room.matchmaking,
            "is_spectator": player is None,
            "player_id": player.id if player else None,
            **lobby_fields(room, 4),
            "max_seats": (
                2
                if room.matchmaking
                and getattr(room, "matchmaking_mode", "2v2") == "1v1"
                else 4
            ),
            "matchmaking_mode": getattr(room, "matchmaking_mode", "2v2"),
            "players": [
                {
                    "id": item.id,
                    "name": item.name,
                    "picture": room.seat_profiles.get(item.id, {}).get("picture"),
                    "city": room.seat_profiles.get(item.id, {}).get("city"),
                    "is_bot": item.id in room.bot_players,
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
        state = room.game.public_state(player.id if player else None)
        for item in state["players"]:
            item["is_bot"] = item["id"] in room.bot_players
            item["picture"] = room.seat_profiles.get(item["id"], {}).get("picture")
            item["city"] = room.seat_profiles.get(item["id"], {}).get("city")
        state["matchmaking"] = room.matchmaking
        state["game_id"] = room.id
        state["auto_next_deal_at"] = (
            room.game.dealer_selection_started_at + AUTO_NEXT_DEAL_SECONDS
            if room.matchmaking
            and room.game.status in ("hand_complete", "baazi_complete")
            and room.game.dealer_selection_kind
            else None
        )
        if state["dealer_selection"]:
            selection = state["dealer_selection"]
            if selection["kind"] == "mutual":
                options = room.players
            else:
                eligible_team = selection["eligible_teams"][0]
                options = [
                    player for index, player in enumerate(room.players)
                    if room.game._team(index) == eligible_team
                ]
            selection["options"] = [player.id for player in options]
        state["is_host"] = room.creator_id == user_id and not room.matchmaking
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