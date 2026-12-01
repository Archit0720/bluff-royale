import random
import time
from dataclasses import dataclass, field

from .card import Card, Rank, Suit

STARTING_COINS = 20
TOP_UP_AMOUNT = 20
MAX_TOP_UPS = 3
ANTE = 2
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
    coins: int = STARTING_COINS
    cards: tuple[Card, ...] = ()
    seen: bool = False
    folded: bool = False
    top_ups: int = 0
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


@dataclass
class TeenPattiGame:
    players: list[TeenPattiPlayer]
    status: str = "waiting"
    pot: int = 0
    current_stake: int = 1
    current_player_index: int = 0
    winner_id: str | None = None
    reveal_hands: bool = False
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
        if any(player.coins < ANTE for player in self.players):
            raise ValueError("Every player needs at least 2 coins to start a hand.")
        self.pot = 0
        self.current_stake = 1
        self.current_player_index = 0
        self.winner_id = None
        self.reveal_hands = False
        self.event_log.clear()
        deck = [Card(rank, suit) for suit in Suit for rank in Rank]
        (random.Random(seed) if seed is not None else random).shuffle(deck)
        for index, player in enumerate(self.players):
            player.seen = False
            player.folded = False
            player.cards = ()
            player.contributed = 0
            player.payout = 0
            player.cards = tuple(deck[index * 3:index * 3 + 3])
            self._contribute(player, ANTE)
        self.pot = ANTE * len(self.players)
        self.status = "playing"
        self.current_player_index = 0
        self._record({"type": "start"})

    def act(self, player_id, action):
        if self.status != "playing":
            raise RuntimeError("The Teen Patti hand is not active.")
        if self.current_player.id != player_id:
            raise ValueError("It is not this player's turn.")

        player = self.current_player
        if action == "see":
            if player.seen:
                raise ValueError("You have already seen your cards.")
            player.seen = True
            self._record({"type": "see", "player_id": player_id})
            return

        if action == "top_up":
            if player.top_ups >= MAX_TOP_UPS:
                raise ValueError("You have used all 3 free top-ups for this game.")
            player.coins += TOP_UP_AMOUNT
            player.top_ups += 1
            self._record(
                {
                    "type": "top_up",
                    "player_id": player_id,
                    "amount": TOP_UP_AMOUNT,
                    "top_ups": player.top_ups,
                }
            )
            return

        if action == "fold":
            player.folded = True
            self._record({"type": "fold", "player_id": player_id})
            self._settle_if_one_remains()
            if self.status == "playing":
                self._advance()
            return

        if action == "chaal":
            amount = self.current_stake * (2 if player.seen else 1)
            self._contribute(player, amount)
            self.pot += amount
            self.current_stake += 1
            self._record(
                {
                    "type": "chaal",
                    "player_id": player_id,
                    "amount": amount,
                    "seen": player.seen,
                    "pot": self.pot,
                }
            )
            self._advance()
            return

        if action == "show":
            active = self.active_players
            if len(active) != 2:
                raise ValueError("A show is available when only two players remain.")
            fee = self.current_stake * 2
            if any(opponent.coins < fee for opponent in active):
                raise ValueError(
                    "Both remaining players need enough coins to pay the show fee."
                )
            for opponent in active:
                self._contribute(opponent, fee)
                self.pot += fee
            winner = max(active, key=lambda opponent: hand_strength(opponent.cards))
            self.reveal_hands = True
            self._record(
                {
                    "type": "show",
                    "player_id": player_id,
                    "opponent_id": next(
                        opponent.id for opponent in active if opponent.id != player_id
                    ),
                    "winner_id": winner.id,
                    "hands": {
                        opponent.id: [str(card) for card in opponent.cards]
                        for opponent in active
                    },
                    "pot": self.pot,
                }
            )
            self._settle(winner)
            return

        raise ValueError("Unknown Teen Patti action.")

    def _contribute(self, player, amount):
        if player.coins < amount:
            raise ValueError(
                f"This action costs {amount} coins. Top up or fold to continue."
            )
        player.coins -= amount
        player.contributed += amount

    def _advance(self):
        if self.status != "playing":
            return
        for offset in range(1, len(self.players) + 1):
            index = (self.current_player_index + offset) % len(self.players)
            if self.players[index].active:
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

        return {
            "status": self.status,
            "pot": self.pot,
            "current_stake": self.current_stake,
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
            "available_actions": self._available_actions(player) if player else [],
            "players": [
                {
                    "id": item.id,
                    "name": item.name,
                    "coins": item.coins,
                    "seen": item.seen,
                    "folded": item.folded,
                    "top_ups": item.top_ups,
                    "top_up_coins": item.top_ups * TOP_UP_AMOUNT,
                    "top_ups_left": MAX_TOP_UPS - item.top_ups,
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
        if (
            self.status != "playing"
            or player is None
            or self.current_player.id != player.id
        ):
            return []
        actions = ["fold"]
        if player.top_ups < MAX_TOP_UPS:
            actions.append("top_up")
        if not player.seen:
            actions.append("see")
        amount = self.current_stake * (2 if player.seen else 1)
        if player.coins >= amount:
            actions.append("chaal")
        if len(self.active_players) == 2:
            fee = self.current_stake * 2
            if all(item.coins >= fee for item in self.active_players):
                actions.append("show")
        return actions
