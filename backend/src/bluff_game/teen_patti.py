import random
import time
from dataclasses import dataclass, field

from .card import Card, Rank, Suit

STARTING_COINS = 100
ANTE = 1
INITIAL_STAKE = 2
MAX_BLIND_PLAYS = 2
MAX_SHOW_DECLINES = 2
MAX_PLAYERS = 8
RANK_VALUES = {
    Rank.TWO: 2,
    Rank.THREE: 3,
    Rank.FOUR: 4,
    Rank.FIVE: 5,
    Rank.SIX: 6,
    Rank.SEVEN: 7,
    Rank.EIGHT: 8,
    Rank.NINE: 9,
    Rank.TEN: 10,
    Rank.JACK: 11,
    Rank.QUEEN: 12,
    Rank.KING: 13,
    Rank.ACE: 14,
}


@dataclass
class TeenPattiPlayer:
    id: str
    name: str
    is_bot: bool = False
    picture: str | None = None
    coins: int = STARTING_COINS
    cards: tuple[Card, ...] = ()
    seen: bool = False
    folded: bool = False
    blind_plays: int = 0
    show_declines: int = 0
    contributed: int = 0
    payout: int = 0
    eliminated: bool = False

    @property
    def active(self):
        return not self.folded


def hand_strength(cards):
    values = sorted((RANK_VALUES[card.rank] for card in cards), reverse=True)
    same_suit = len({card.suit for card in cards}) == 1
    same_rank = len(set(values)) == 1
    counts = sorted((values.count(value) for value in set(values)), reverse=True)

    if same_rank:
        return (6, values[0])

    sequence_high = None
    if values == [14, 13, 12]:
        sequence_high = 15
    elif values == [14, 3, 2]:
        sequence_high = 14
    elif values[0] - values[2] == 2 and len(set(values)) == 3:
        sequence_high = values[0]

    if same_suit and sequence_high is not None:
        return (5, sequence_high)
    if sequence_high is not None:
        return (4, sequence_high)
    if same_suit:
        return (3, *values)
    if counts == [2, 1]:
        pair = next(value for value in values if values.count(value) == 2)
        kicker = next(value for value in values if value != pair)
        return (2, pair, kicker)
    return (1, *values)


def describe_hand(cards):
    strength = hand_strength(cards)
    values = sorted((RANK_VALUES[card.rank] for card in cards), reverse=True)
    rank_names = {score: rank.name.title() for rank, score in RANK_VALUES.items()}
    labels = {
        1: "High card",
        2: "Pair",
        3: "Color",
        4: "Sequence",
        5: "Pure sequence",
        6: "Trail",
    }
    if strength[0] == 6:
        detail = f"{rank_names[strength[1]]} trail"
    elif strength[0] in (4, 5):
        high = (
            rank_names[3]
            if values == [14, 3, 2]
            else "Ace" if strength[1] == 15 else rank_names[strength[1]]
        )
        detail = f"{high}-high {labels[strength[0]].lower()}"
    elif strength[0] == 3:
        detail = f"{rank_names[strength[1]]}-high color"
    elif strength[0] == 2:
        pair_value, kicker = strength[1:]
        detail = f"pair of {rank_names[pair_value]}s, {rank_names[kicker]} kicker"
    else:
        detail = f"{rank_names[values[0]]}-high"
    return f"{labels[strength[0]]}: {detail}"


@dataclass
class TeenPattiGame:
    players: list[TeenPattiPlayer]
    status: str = "waiting"
    pot: int = 0
    current_stake: int = INITIAL_STAKE
    current_player_index: int = 0
    winner_id: str | None = None
    reveal_hands: bool = False
    pending_show: dict | None = None
    last_show: dict | None = None
    event_log: list[dict] = field(default_factory=list)

    @property
    def current_player(self):
        return self.players[self.current_player_index]

    @property
    def active_players(self):
        return [player for player in self.players if player.active]

    def start(self, seed=None):
        if not 2 <= len(self.players) <= MAX_PLAYERS:
            raise ValueError("Teen Patti requires 2 to 8 players.")
        eligible = [player for player in self.players if player.coins >= ANTE]
        if len(eligible) < 2:
            raise ValueError("At least 2 players need 1 coin to start a hand.")
        self.pot = 0
        self.current_stake = INITIAL_STAKE
        self.winner_id = None
        self.reveal_hands = False
        self.pending_show = None
        self.last_show = None
        self.event_log.clear()
        deck = [Card(rank, suit) for suit in Suit for rank in Rank]
        rng = random.Random(seed) if seed is not None else random
        rng.shuffle(deck)
        for player in self.players:
            player.seen = False
            player.folded = player.coins < ANTE
            player.eliminated = player.folded
            player.blind_plays = 0
            player.show_declines = 0
            player.cards = ()
            player.contributed = 0
            player.payout = 0
        for index, player in enumerate(eligible):
            player.cards = tuple(deck[index * 3:index * 3 + 3])
            self._contribute(player, ANTE)
        self.pot = ANTE * len(eligible)
        self.status = "playing"
        self.current_player_index = self.players.index(rng.choice(eligible))
        self._record(
            {"type": "start", "player_id": self.current_player.id, "boot": ANTE}
        )
        current = self.current_player
        if current.coins < self._call_amount(current):
            current.folded = True
            self._record(
                {
                    "type": "auto_fold",
                    "player_id": current.id,
                    "reason": "insufficient_coins",
                }
            )
            self._settle_if_one_remains()
            if self.status == "playing":
                self._advance()

    def act(self, player_id, action):
        if self.status != "playing":
            raise RuntimeError("The Teen Patti hand is not active.")

        player = next((item for item in self.players if item.id == player_id), None)
        if player is None or player.folded:
            raise ValueError("This player is no longer active.")
        if action == "see":
            if player.seen:
                raise ValueError("You have already seen your cards.")
            player.seen = True
            self._record({"type": "see", "player_id": player_id})
            return
        if self.pending_show is not None:
            if player_id != self.pending_show["target_id"]:
                raise ValueError("Wait for the show request to be answered.")
            if action == "decline_show":
                return self._decline_show(player)
            if action == "accept_show":
                return self._accept_show(player)
            raise ValueError("Answer the pending show request first.")
        if self.current_player.id != player_id:
            raise ValueError("It is not this player's turn.")

        if action == "fold":
            player.folded = True
            self._record({"type": "fold", "player_id": player_id})
            self._settle_if_one_remains()
            if self.status == "playing":
                self._advance()
            return

        if action == "chaal":
            if not player.seen and player.blind_plays >= MAX_BLIND_PLAYS:
                raise ValueError("See your cards before making another blind chaal.")
            amount = self._call_amount(player)
            self._contribute(player, amount)
            self.pot += amount
            if not player.seen:
                player.blind_plays += 1
            self._record(
                {
                    "type": "chaal",
                    "player_id": player_id,
                    "amount": amount,
                    "seen": player.seen,
                    "stake": self.current_stake,
                    "pot": self.pot,
                }
            )
            self._advance()
            return

        if action == "double":
            if not player.seen and player.blind_plays >= MAX_BLIND_PLAYS:
                raise ValueError("See your cards before making another blind chaal.")
            new_stake = self.current_stake * 2
            amount = (new_stake + 1) // 2 if not player.seen else new_stake
            if player.coins < amount:
                raise ValueError(
                    f"Doubling costs {amount} coins. Fold or choose another available action."
                )
            player.blind_plays += int(not player.seen)
            self.current_stake = new_stake
            self._contribute(player, amount)
            self.pot += amount
            self._record(
                {
                    "type": "double",
                    "player_id": player_id,
                    "amount": amount,
                    "seen": player.seen,
                    "stake": self.current_stake,
                    "pot": self.pot,
                }
            )
            self._advance()
            return

        if action in ("show", "ask_show"):
            return self._request_show(player)

        if action in ("accept_show", "decline_show"):
            raise ValueError("There is no show request to answer.")

        raise ValueError("Unknown Teen Patti action.")

    def _call_amount(self, player):
        return self.current_stake if player.seen else (self.current_stake + 1) // 2

    def _next_active_after(self, player_index):
        for offset in range(1, len(self.players) + 1):
            index = (player_index + offset) % len(self.players)
            if self.players[index].active:
                return self.players[index]
        raise RuntimeError("No active player remains.")

    def _request_show(self, requester):
        active = self.active_players
        if len(active) < 2:
            raise RuntimeError("There is nobody left to show.")
        target = self._next_active_after(self.players.index(requester))
        costs = (self._call_amount(requester), self._call_amount(target))

        if len(active) == 2:
            if any(player.coins < cost for player, cost in zip((requester, target), costs)):
                raise ValueError("Both players need enough coins to show.")
            self._resolve_show(requester, target, final=True, costs=costs)
            return

        requester_cost, target_cost = costs
        if requester.coins < requester_cost:
            raise ValueError("You need enough coins to request a show.")
        if target.coins < target_cost:
            raise ValueError("The next player cannot afford a show.")

        self.pending_show = {
            "requester_id": requester.id,
            "target_id": target.id,
            "requester_cost": requester_cost,
            "target_cost": target_cost,
        }
        self._record(
            {
                "type": "show_requested",
                "requester_id": requester.id,
                "target_id": target.id,
            }
        )

    def _accept_show(self, target):
        request = self.pending_show
        requester = next(
            player for player in self.players
            if player.id == request["requester_id"]
        )
        costs = (request["requester_cost"], request["target_cost"])
        if any(player.coins < cost for player, cost in zip((requester, target), costs)):
            raise ValueError("Both players need enough coins to accept the show.")
        self.pending_show = None
        self._resolve_show(requester, target, final=False, costs=costs)

    def _decline_show(self, target):
        if target.show_declines >= MAX_SHOW_DECLINES:
            raise ValueError("You have used both show-request declines this hand.")
        requester_id = self.pending_show["requester_id"]
        target.show_declines += 1
        self.pending_show = None
        self.last_show = {
            "id": str(time.time_ns()),
            "kind": "declined",
            "requester_id": requester_id,
            "opponent_id": target.id,
            "requester_name": next(
                player.name for player in self.players if player.id == requester_id
            ),
            "opponent_name": target.name,
            "declines_left": MAX_SHOW_DECLINES - target.show_declines,
            "reason": f"{target.name} declined the show request. "
            f"{target.show_declines} of {MAX_SHOW_DECLINES} declines used.",
            "created_at": time.time(),
        }
        self._record(
            {
                "type": "show_declined",
                "requester_id": requester_id,
                "target_id": target.id,
                "declines_left": MAX_SHOW_DECLINES - target.show_declines,
            }
        )
        self._advance()

    def _resolve_show(self, requester, opponent, final, costs):
        for player, cost in zip((requester, opponent), costs):
            self._contribute(player, cost)
            self.pot += cost
        participants = [
            player for player in self.players
            if player.id in {requester.id, opponent.id}
        ]
        winner = max(participants, key=lambda player: hand_strength(player.cards))
        loser = opponent if winner.id == requester.id else requester
        winner_hand = describe_hand(winner.cards)
        loser_hand = describe_hand(loser.cards)
        if hand_strength(winner.cards) == hand_strength(loser.cards):
            reason = (
                f"Both had {winner_hand}. {winner.name} wins the exact tie by "
                "table seat order."
            )
        else:
            reason = f"{winner_hand} beats {loser_hand}."
        self.last_show = {
            "id": str(time.time_ns()),
            "kind": "final" if final else "side",
            "requester_id": requester.id,
            "opponent_id": opponent.id,
            "winner_id": winner.id,
            "loser_id": loser.id,
            "players": [
                {
                    "id": player.id,
                    "name": player.name,
                    "cards": [str(card) for card in player.cards],
                    "hand": describe_hand(player.cards),
                }
                for player in participants
            ],
            "reason": reason,
            "created_at": time.time(),
        }
        self._record(
            {
                "type": "show_resolved",
                "kind": self.last_show["kind"],
                "requester_id": requester.id,
                "opponent_id": opponent.id,
                "winner_id": winner.id,
                "loser_id": loser.id,
                "pot": self.pot,
            }
        )
        if final:
            self.reveal_hands = True
            self._settle(winner)
            return

        loser.folded = True
        self._advance()

    def _contribute(self, player, amount):
        if player.coins < amount:
            raise ValueError(
                f"This action costs {amount} coins. Fold or choose another available action."
            )
        player.coins -= amount
        player.contributed += amount

    def _advance(self):
        if self.status != "playing":
            return
        for offset in range(1, len(self.players) + 1):
            index = (self.current_player_index + offset) % len(self.players)
            player = self.players[index]
            if not player.active:
                continue
            if player.coins < self._call_amount(player):
                player.folded = True
                self._record(
                    {
                        "type": "auto_fold",
                        "player_id": player.id,
                        "reason": "insufficient_coins",
                    }
                )
                self._settle_if_one_remains()
                if self.status != "playing":
                    return
                continue
            self.current_player_index = index
            return

    def _settle_if_one_remains(self):
        active = self.active_players
        if len(active) == 1:
            self._settle(active[0])

    def _settle(self, winner):
        winner.payout = self.pot
        winner.coins += self.pot
        self.winner_id = winner.id
        self.status = "finished"
        self._record(
            {
                "type": "finished",
                "winner_id": winner.id,
                "pot": self.pot,
            }
        )

    def _record(self, event):
        self.event_log.append({**event, "at": time.time()})

    def public_state(self, player_id=None):
        player = next((item for item in self.players if item.id == player_id), None)
        if player_id is not None and player is None:
            raise PermissionError("You are not a player in this Teen Patti room.")

        pending_show = None
        if self.pending_show and player is not None:
            requester = next(
                item for item in self.players
                if item.id == self.pending_show["requester_id"]
            )
            target = next(
                item for item in self.players
                if item.id == self.pending_show["target_id"]
            )
            if player.id == requester.id:
                pending_show = {
                    "role": "requester",
                    "opponent_name": target.name,
                }
            elif player.id == target.id:
                pending_show = {
                    "role": "target",
                    "opponent_name": requester.name,
                    "declines_left": MAX_SHOW_DECLINES - player.show_declines,
                }

        show_result = None
        if self.last_show:
            participants = {
                self.last_show["requester_id"],
                self.last_show["opponent_id"],
            }
            if self.last_show["kind"] == "final" or player_id in participants:
                show_result = self.last_show

        return {
            "status": self.status,
            "pot": self.pot,
            "current_stake": self.current_stake,
            "boot": ANTE,
            "current_player_id": (
                self.current_player.id if self.status == "playing" else None
            ),
            "winner_id": self.winner_id,
            "your_hand": (
                [str(card) for card in player.cards]
                if player and (player.seen or self.reveal_hands)
                else None
            ),
            "your_seen": bool(player and player.seen),
            "your_blind_plays": player.blind_plays if player else 0,
            "your_show_declines": (
                MAX_SHOW_DECLINES - player.show_declines if player else 0
            ),
            "call_amount": self._call_amount(player) if player else 0,
            "double_amount": (
                (self.current_stake * 2 + 1) // 2
                if player and not player.seen
                else self.current_stake * 2 if player else 0
            ),
            "next_show_target_name": (
                self._next_active_after(self.players.index(player)).name
                if player
                and player.id == self.current_player.id
                and len(self.active_players) >= 2
                else None
            ),
            "pending_show": pending_show,
            "show_result": show_result,
            "available_actions": self._available_actions(player) if player else [],
            "players": [
                {
                    "id": item.id,
                    "name": item.name,
                    "coins": item.coins,
                    "seen": item.seen,
                    "folded": item.folded,
                    "eliminated": item.eliminated,
                    "blind_plays": item.blind_plays,
                    "show_declines_left": (
                        MAX_SHOW_DECLINES - item.show_declines
                    ),
                    "contributed": item.contributed,
                    "payout": item.payout,
                    "net": item.payout - item.contributed,
                    "lost": max(0, item.contributed - item.payout),
                    "cards": (
                        [str(card) for card in item.cards]
                        if self.reveal_hands and not item.folded
                        else None
                    ),
                }
                for item in self.players
            ],
            "recent_events": self.event_log[-10:],
        }

    def _available_actions(self, player):
        if self.status != "playing" or player is None:
            return []

        actions = ["see"] if not player.seen and not player.folded else []
        if self.pending_show is not None:
            if player.id == self.pending_show["target_id"]:
                actions.append("accept_show")
            else:
                return actions
            if player.show_declines < MAX_SHOW_DECLINES:
                actions.append("decline_show")
            return actions

        if self.current_player.id != player.id:
            return actions

        actions.append("fold")
        blind_limit_reached = (
            not player.seen and player.blind_plays >= MAX_BLIND_PLAYS
        )
        if not blind_limit_reached and player.coins >= self._call_amount(player):
            actions.append("chaal")
        double_stake = self.current_stake * 2
        double_cost = (
            (double_stake + 1) // 2 if not player.seen else double_stake
        )
        if not blind_limit_reached and player.coins >= double_cost:
            actions.append("double")

        target = self._next_active_after(self.players.index(player))
        if len(self.active_players) >= 2:
            requester_cost = self._call_amount(player)
            target_cost = self._call_amount(target)
            if len(self.active_players) == 2:
                show_can_be_paid = all(
                    participant.coins >= cost
                    for participant, cost in (
                        (player, requester_cost),
                        (target, target_cost),
                    )
                )
            else:
                show_can_be_paid = (
                    player.coins >= requester_cost
                    and target.coins >= target_cost
                )
            if show_can_be_paid:
                actions.append("show")
        return actions
