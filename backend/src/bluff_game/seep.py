import copy
import random
import time
from dataclasses import dataclass, field

RANKS = ("A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K")
SUITS = ("C", "D", "H", "S")
RANK_VALUE = {rank: value for value, rank in enumerate(RANKS, 1)}
RANK_VALUE.update({"J": 11, "Q": 12, "K": 13})


def card_value(card):
    return RANK_VALUE[card[:-1]]


def card_points(card):
    value = card_value(card)
    if card.endswith("S"):
        return value
    if card[:-1] == "A":
        return 1
    if card == "10D":
        return 6
    return 0


@dataclass
class SeepPlayer:
    id: str
    name: str
    cards: list[str] = field(default_factory=list)
    captured: list[str] = field(default_factory=list)


@dataclass
class SeepGame:
    players: list[SeepPlayer]
    mode: str
    status: str = "waiting"
    floor: list[str] = field(default_factory=list)
    houses: list[dict] = field(default_factory=list)
    team_scores: dict[int, int] = field(default_factory=dict)
    hand_scores: dict[int, int] = field(default_factory=dict)
    team_captures: dict[int, list[str]] = field(default_factory=dict)
    current_player_index: int = 0
    bidder_index: int = 0
    dealer_index: int = 0
    bid_value: int | None = None
    pending_deck: list[str] = field(default_factory=list)
    deck_cursor: int = 0
    deal_stage: int = 0
    last_capturing_team: int | None = None
    sweeps: list[dict] = field(default_factory=list)
    hand_number: int = 0
    baazi_number: int = 1
    baazi_started_hand: int = 1
    baazi_history: list[dict] = field(default_factory=list)
    baazi_outcome: dict | None = None
    winner_team: int | None = None
    dealer_selection_kind: str | None = None
    dealer_selection_teams: list[int] = field(default_factory=list)
    dealer_votes: dict[int, str | None] = field(default_factory=dict)
    dealer_selection_started_at: float = 0
    event_log: list[dict] = field(default_factory=list)
    deal_history: list[dict] = field(default_factory=list)
    started_at: float = 0
    plays_this_deal: int = 0
    turn_seconds: int = 25
    turn_started_at: float = 0
    last_move: dict | None = None
    move_seq: int = 0

    def __setstate__(self, state):
        self.__dict__.update(state)
        if "baazi_number" not in state:
            self.baazi_number = 1
        if "baazi_started_hand" not in state:
            self.baazi_started_hand = 1
        if "baazi_history" not in state:
            self.baazi_history = []
        if "baazi_outcome" not in state:
            self.baazi_outcome = None
        if "dealer_selection_kind" not in state:
            self.dealer_selection_kind = None
        if "dealer_selection_teams" not in state:
            self.dealer_selection_teams = []
        if "dealer_votes" not in state:
            self.dealer_votes = {}
        if "dealer_selection_started_at" not in state:
            self.dealer_selection_started_at = (
                self.event_log[-1]["at"] if self.event_log else time.time()
            )
        if "deal_stage" not in state:
            self.deal_stage = 2
        if self.status == "finished":
            self.status = "baazi_complete"
            loser_team = 1 - self.winner_team
            reason = (
                "khoti"
                if self.hand_scores.get(loser_team, 0) < 20
                else "100-point lead"
            )
            self.baazi_outcome = {
                "winner_team": self.winner_team,
                "reason": reason,
                "team_scores": dict(self.team_scores),
                "hand_number": self.hand_number,
            }
            if "baazi_history" not in state:
                self.baazi_history.append({
                    "baazi_number": self.baazi_number,
                    "winner_team": self.winner_team,
                    "reason": reason,
                    "team_scores": dict(self.team_scores),
                    "first_hand": self.baazi_started_hand,
                    "last_hand": self.hand_number,
                })
            self.dealer_selection_kind = "baazi"
            self.dealer_selection_teams = [loser_team]
            self.dealer_votes = {loser_team: None}
        elif self.status == "hand_complete" and "dealer_selection_kind" not in state:
            if self.hand_scores.get(0) == self.hand_scores.get(1):
                self.dealer_selection_kind = "mutual"
                self.dealer_selection_teams = [0, 1]
            else:
                self.dealer_selection_kind = "team"
                self.dealer_selection_teams = [
                    0 if self.hand_scores.get(0, 0) < self.hand_scores.get(1, 0) else 1
                ]
            self.dealer_votes = {team: None for team in self.dealer_selection_teams}

    def start(self, seed=None):
        if self.mode not in ("1v1", "2v2"):
            raise ValueError("Choose either 1v1 or 2v2.")
        expected = 2 if self.mode == "1v1" else 4
        if len(self.players) != expected:
            raise ValueError(f"Seep {self.mode} requires exactly {expected} players.")
        self.team_scores = {0: 0, 1: 0}
        self.hand_number = 0
        self.baazi_number = 1
        self.baazi_started_hand = 1
        self.baazi_history.clear()
        self.baazi_outcome = None
        self.winner_team = None
        self.started_at = time.time()
        self.event_log.clear()
        self.deal_history.clear()
        self.dealer_selection_kind = None
        self.dealer_selection_teams.clear()
        self.dealer_votes.clear()
        self.dealer_index = random.Random(seed).randrange(len(self.players)) if seed is not None else random.randrange(len(self.players))
        self._start_deal(seed)

    def _team(self, player_index):
        return player_index % 2

    def _start_deal(self, seed=None):
        self.dealer_selection_kind = None
        self.dealer_selection_teams.clear()
        self.dealer_votes.clear()
        self.dealer_selection_started_at = 0
        rng = random.Random(seed + self.hand_number if seed is not None else None)
        while True:
            deck = [f"{rank}{suit}" for suit in SUITS for rank in RANKS]
            rng.shuffle(deck)
            bidder_index = (self.dealer_index + 1) % len(self.players)
            initial_hand = deck[:4]
            if any(card_value(card) >= 9 for card in initial_hand):
                break

        self.hand_number += 1
        self.bidder_index = bidder_index
        self.current_player_index = bidder_index
        self.bid_value = None
        self.floor = deck[4:8]
        self.houses = []
        self.team_captures = {0: [], 1: []}
        self.hand_scores = {0: 0, 1: 0}
        self.sweeps = []
        self.last_capturing_team = None
        self.plays_this_deal = 0
        self.pending_deck = deck
        self.deck_cursor = 8
        self.deal_stage = 0
        for player in self.players:
            player.cards = []
            player.captured = []
        self.players[bidder_index].cards = list(initial_hand)
        self.status = "bidding"
        self._record("deal", player_id=self.players[bidder_index].id, hand=self.hand_number)

    def bid(self, player_id, value):
        if self.status != "bidding":
            raise RuntimeError("The opening bid is not active.")
        player = self.current_player
        if player.id != player_id:
            raise PermissionError("Only the opening player can bid.")
        if type(value) is not int or not 9 <= value <= 13:
            raise ValueError("The opening bid must be from 9 to 13.")
        if not any(card_value(card) == value for card in player.cards):
            raise ValueError("You can only bid a value present in your hand.")
        self.bid_value = value
        self.status = "opening"
        self._record("bid", player_id=player.id, value=value)
        self._set_last_move(player, "bid", house_value=value)

    def _floor_label(self, floor_id):
        house = next((item for item in self.houses if item["id"] == floor_id), None)
        return f"house {house['value']}" if house else floor_id

    def _set_last_move(self, player, kind, card=None, floor_labels=None, house_value=None, auto=False):
        self.move_seq += 1
        self.last_move = {
            "seq": self.move_seq,
            "player_id": player.id,
            "player_name": player.name,
            "kind": kind,
            "card": card,
            "floor": floor_labels or [],
            "house_value": house_value,
            "auto": auto,
        }

    def act(self, player_id, action, card, floor_ids=None, house_value=None, auto=False):
        labels = [self._floor_label(item) for item in (floor_ids or [])]
        player = self.current_player
        self._act(player_id, action, card, floor_ids, house_value)
        self._set_last_move(player, action, card, labels, house_value, auto)

    def turn_expired(self, now=None):
        if self.status not in ("bidding", "opening", "playing"):
            return False
        now = time.time() if now is None else now
        return bool(self.turn_started_at) and now - self.turn_started_at >= self.turn_seconds

    def auto_play_if_expired(self, now=None):
        if not self.turn_expired(now):
            return False
        self.auto_play()
        return True

    @staticmethod
    def _find_subset(items, target, start=0, chosen=()):
        total = sum(value for _, value in chosen)
        if chosen and total == target:
            return list(chosen)
        if total >= target:
            return None
        for index in range(start, len(items)):
            if total + items[index][1] > target:
                continue
            found = SeepGame._find_subset(items, target, index + 1, (*chosen, items[index]))
            if found:
                return found
        return None

    def _capture_ids(self, value):
        remaining = [(card, card_value(card)) for card in self.floor]
        ids = []
        while True:
            group = self._find_subset(remaining, value)
            if not group:
                break
            ids.extend(card for card, _ in group)
            used = {card for card, _ in group}
            remaining = [item for item in remaining if item[0] not in used]
        ids.extend(house["id"] for house in self.houses if house["value"] == value)
        return ids

    def auto_play(self):
        """Play a legal move for the current player when their turn timer expires."""
        player = self.current_player
        if self.status == "bidding":
            value = min(card_value(card) for card in player.cards if card_value(card) >= 9)
            self.bid(player.id, value)
            self._set_last_move(player, "bid", house_value=value, auto=True)
            return
        loose = [(card, card_value(card)) for card in self.floor]
        attempts = []
        for card in player.cards:
            ids = self._capture_ids(card_value(card))
            if ids:
                attempts.append((0, -len(ids), "capture", card, ids, None))
        targets = [self.bid_value] if self.status == "opening" else [9, 10, 11, 12, 13]
        for card in player.cards:
            for target in targets:
                needed = target - card_value(card)
                group = self._find_subset(loose, needed) if needed > 0 else None
                if group:
                    attempts.append((1, 0, "build", card, [item for item, _ in group], target))
            if self.status == "playing":
                for house in self.houses:
                    target = house["value"] + card_value(card)
                    if 9 <= target <= 13:
                        attempts.append((2, 0, "break", card, [house["id"]], target))
        for card in sorted(player.cards, key=lambda item: (card_points(item), card_value(item))):
            attempts.append((3, 0, "throw", card, [], None))
        for _, _, action, card, ids, target in sorted(attempts, key=lambda item: item[:2]):
            trial = copy.deepcopy(self)
            try:
                trial._act(player.id, action, card, ids, target)
            except (ValueError, RuntimeError, PermissionError):
                continue
            self.act(player.id, action, card, ids, target, auto=True)
            return
        raise RuntimeError("No legal automatic move was found.")

    def _act(self, player_id, action, card, floor_ids=None, house_value=None):
        if self.status not in ("opening", "playing"):
            raise RuntimeError("There is no active Seep turn.")
        player = self.current_player
        if player.id != player_id:
            raise PermissionError("It is not your turn.")
        if card not in player.cards:
            raise ValueError("Choose a card from your hand.")
        floor_ids = list(floor_ids or [])
        if len(floor_ids) != len(set(floor_ids)):
            raise ValueError("A table card can only be selected once.")
        is_opening = self.status == "opening"
        value = card_value(card)
        if action != "capture" and self._is_reserved_card(player, card):
            raise ValueError("Keep your last matching card reserved to capture your house.")

        if is_opening:
            if value != self.bid_value and action != "build":
                raise ValueError("Your opening play must use the value you bid.")
            if action == "capture":
                self._capture(player, card, floor_ids, required_value=self.bid_value)
            elif action == "build":
                if not any(card_value(item) == self.bid_value for item in player.cards if item != card):
                    raise ValueError("Keep a card matching your house value in hand.")
                self._build(player, card, floor_ids, self.bid_value)
            elif action == "throw":
                if floor_ids or value != self.bid_value:
                    raise ValueError("Throw a single card matching your bid.")
                if self._has_capture(value) or self._can_build_house(player, self.bid_value):
                    raise ValueError("Capture or build your bid when the floor allows it.")
                player.cards.remove(card)
                self.floor.append(card)
            else:
                raise ValueError("Choose capture, build, or throw for your opening play.")
            self.plays_this_deal += 1
            self.status = "playing"
            self._deal_remaining_cards()
            self.current_player_index = (self.bidder_index + 1) % len(self.players)
            self._advance_if_empty()
            self._record("opening_play", player_id=player.id, action=action)
            return

        if action == "capture":
            self._capture(player, card, floor_ids)
        elif action == "build":
            self._build(player, card, floor_ids, house_value)
        elif action == "break":
            self._break_house(player, card, floor_ids, house_value)
        elif action == "throw":
            if floor_ids:
                raise ValueError("A throw cannot include table cards.")
            if self._has_capture(value):
                raise ValueError("You must capture when your card can take from the floor.")
            player.cards.remove(card)
            self.floor.append(card)
        else:
            raise ValueError("Choose capture, build, or throw.")

        self.plays_this_deal += 1
        self._record(action, player_id=player.id)
        self._advance_turn()

    def _deal_remaining_cards(self):
        if self.mode == "2v2":
            for offset in range(len(self.players)):
                player = self.players[(self.bidder_index + offset) % len(self.players)]
                count = 8 if player.id == self.players[self.bidder_index].id else 12
                player.cards.extend(self.pending_deck[self.deck_cursor:self.deck_cursor + count])
                self.deck_cursor += count
            self.pending_deck = []
            self.deal_stage = 2
        else:
            bidder = self.players[self.bidder_index]
            other = self.players[(self.bidder_index + 1) % 2]
            bidder.cards.extend(self.pending_deck[self.deck_cursor:self.deck_cursor + 8])
            self.deck_cursor += 8
            other.cards.extend(self.pending_deck[self.deck_cursor:self.deck_cursor + 12])
            self.deck_cursor += 12
            self.pending_deck = self.pending_deck[self.deck_cursor:]
            self.deck_cursor = 0
            self.deal_stage = 1

    def _deal_next_1v1_packet(self):
        if self.mode != "1v1" or self.deal_stage != 1:
            return False
        bidder = self.players[self.bidder_index]
        other = self.players[(self.bidder_index + 1) % 2]
        bidder.cards.extend(self.pending_deck[self.deck_cursor:self.deck_cursor + 12])
        self.deck_cursor += 12
        other.cards.extend(self.pending_deck[self.deck_cursor:self.deck_cursor + 12])
        self.deck_cursor += 12
        self.pending_deck = []
        self.deal_stage = 2
        self._record("cards_dealt", packet=2)
        return True

    def _selected_floor(self, floor_ids):
        if not floor_ids:
            raise ValueError("Select one or more cards or houses from the floor.")
        houses = {house["id"]: house for house in self.houses}
        selected_houses = [houses[item] for item in floor_ids if item in houses]
        selected_cards = [item for item in floor_ids if item in self.floor]
        if len(selected_houses) + len(selected_cards) != len(floor_ids):
            raise ValueError("One or more selected floor items are no longer available.")
        return selected_houses, selected_cards

    def _capture(self, player, card, floor_ids, required_value=None):
        selected_houses, selected_cards = self._selected_floor(floor_ids)
        value = card_value(card)
        if required_value is not None and value != required_value:
            raise ValueError("Play a card matching your opening bid.")
        if len(selected_houses) > 1:
            raise ValueError("Capture at most one house with a card.")
        matching_house = next((house for house in self.houses if house["value"] == value), None)
        if matching_house is not None and matching_house not in selected_houses:
            raise ValueError("You must capture the matching house when you play its value.")
        if selected_houses and selected_houses[0]["value"] != value:
            raise ValueError("Play a card matching the house value.")
        loose_values = [card_value(item) for item in selected_cards]
        if selected_cards and not self._partitionable(loose_values, value):
            raise ValueError("Selected loose cards must form one or more non-overlapping groups of your card value.")
        if not selected_cards and not selected_houses:
            raise ValueError("Select a matching house or a group of loose cards to capture.")
        remaining_values = [
            card_value(item) for item in self.floor if item not in selected_cards
        ]
        if self._sum_possible(remaining_values, value):
            raise ValueError("Capture every available loose-card group matching your card.")
        captured = list(selected_cards)
        for item in selected_cards:
            self.floor.remove(item)
        if selected_houses:
            captured.extend(selected_houses[0]["cards"])
            self.houses.remove(selected_houses[0])
        player.cards.remove(card)
        captured.append(card)
        team = self._team(self.players.index(player))
        player.captured.extend(captured)
        self.team_captures[team].extend(captured)
        self.last_capturing_team = team
        if not self.floor and not self.houses:
            is_last_play = not any(item.cards for item in self.players)
            prior_seeps = sum(1 for sweep in self.sweeps if sweep["team"] == team)
            penalty = 100 if prior_seeps >= 2 else 0
            bonus = 0 if is_last_play or penalty else 25 if self.plays_this_deal == 0 else 50
            seep = {"team": team, "player_id": player.id, "bonus": bonus}
            if penalty:
                seep["penalty"] = penalty
            self.sweeps.append(seep)
            self._record("seep", player_id=player.id, bonus=bonus, penalty=penalty)

    def _build(self, player, card, floor_ids, house_value):
        if house_value is None or type(house_value) is not int or not 9 <= house_value <= 13:
            raise ValueError("Choose a house value from 9 to 13.")
        selected_houses, selected_cards = (
            self._selected_floor(floor_ids) if floor_ids else ([], [])
        )
        if selected_houses:
            raise ValueError("Build with loose floor cards, not an existing house.")
        house = next((item for item in self.houses if item["value"] == house_value), None)
        if house is None and len(self.houses) >= 2:
            raise ValueError("At most two different houses may be built.")
        if house is not None and house["cemented"]:
            raise ValueError("A Pakka house cannot be increased.")

        needed = house_value - card_value(card)
        selected_values = [(item, card_value(item)) for item in selected_cards]
        first_group = self._find_subset(selected_values, needed) if needed else []
        if first_group is None or (needed and not selected_cards):
            raise ValueError("Your card and a selected floor group must make the house value.")
        first_ids = {item for item, _ in first_group}
        extra_cards = [item for item in selected_cards if item not in first_ids]
        extra_values = [card_value(item) for item in extra_cards]
        if extra_cards and not self._partitionable(extra_values, house_value):
            raise ValueError("Every additional floor group must match the house value.")
        remaining_values = [
            card_value(item) for item in self.floor if item not in selected_cards
        ]
        if self._sum_possible(remaining_values, house_value):
            raise ValueError("Add every remaining disjoint floor group matching the house value.")

        player_index = self.players.index(player)
        team = self._team(player_index)
        keeper_remains = any(
            card_value(item) == house_value
            for item in player.cards
            if item != card
        )
        owner_ids = house.get("owner_ids", []) if house else []
        partner_owns = bool(
            house
            and any(
                owner_id != player.id
                and self._team(index) == team
                for owner_id in owner_ids
                for index, owner in enumerate(self.players)
                if owner.id == owner_id
            )
        )
        if not keeper_remains and not partner_owns:
            raise ValueError("Keep a card matching the house value in your hand.")

        groups = [[card, *[item for item, _ in first_group]]]
        if extra_cards:
            remaining = [(item, card_value(item)) for item in extra_cards]
            while remaining:
                group = self._find_subset(remaining, house_value)
                if not group:
                    raise ValueError("Additional floor cards must form complete house groups.")
                groups.append([item for item, _ in group])
                used = {item for item, _ in group}
                remaining = [entry for entry in remaining if entry[0] not in used]

        player.cards.remove(card)
        for item in selected_cards:
            self.floor.remove(item)
        built_cards = [card, *selected_cards]
        if house is None:
            house = {
                "id": f"house-{self.hand_number}-{len(self.houses) + 1}",
                "value": house_value,
                "cards": [],
                "groups": [],
                "owners": [team],
                "owner_ids": [player.id],
                "supporters": [],
                "cemented": False,
            }
            self.houses.append(house)
        else:
            if "groups" not in house:
                house["groups"] = [list(house["cards"])]
            if keeper_remains and player.id not in owner_ids:
                owner_ids.append(player.id)
                if team not in house.setdefault("owners", []):
                    house["owners"].append(team)
            elif partner_owns and player.id not in house.setdefault("supporters", []):
                house["supporters"].append(player.id)
            house["owner_ids"] = owner_ids
        house["cards"].extend(built_cards)
        house["groups"].extend(groups)
        house["cemented"] = len(house["groups"]) >= 2

    def _break_house(self, player, card, floor_ids, house_value):
        selected_houses, selected_cards = self._selected_floor(floor_ids)
        if len(selected_houses) != 1 or selected_cards:
            raise ValueError("Select one ordinary house to break.")
        house = selected_houses[0]
        team = self._team(self.players.index(player))
        if house["cemented"]:
            raise ValueError("A Pakka house cannot be broken.")
        owner_ids = house.get("owner_ids")
        if player.id in (owner_ids or []) or (
            owner_ids is None and team in house.get("owners", [])
        ):
            raise ValueError("You cannot break your own house.")
        new_value = house["value"] + card_value(card)
        if new_value != house_value or not 9 <= new_value <= 13:
            raise ValueError("The played card must raise the house to a value from 9 to 13.")
        if not any(card_value(item) == new_value for item in player.cards if item != card):
            raise ValueError("Keep a card matching the new house value in your hand.")
        merged_house = next(
            (item for item in self.houses if item is not house and item["value"] == new_value),
            None,
        )
        if merged_house is not None and merged_house["cemented"]:
            raise ValueError("A Pakka house cannot be increased.")
        player.cards.remove(card)
        raised_group = [*house["cards"], card]
        if merged_house:
            if "groups" not in merged_house:
                merged_house["groups"] = [list(merged_house["cards"])]
            merged_house["cards"].extend(raised_group)
            merged_house["groups"].append(raised_group)
            merged_house["cemented"] = True
            merged_house["owners"] = list(dict.fromkeys(merged_house["owners"] + [team]))
            merged_house["owner_ids"] = list(dict.fromkeys(
                merged_house.get("owner_ids", []) + [player.id]
            ))
            self.houses.remove(house)
        else:
            house["value"] = new_value
            house["cards"].append(card)
            house["groups"] = [raised_group]
            house["owners"] = [team]
            house["owner_ids"] = [player.id]
            house["supporters"] = []

    def _has_capture(self, value):
        if any(house["value"] == value for house in self.houses):
            return True
        return self._sum_possible((card_value(card) for card in self.floor), value)

    def _is_reserved_card(self, player, card):
        value = card_value(card)
        return any(
            house["value"] == value
            and player.id in house.get("owner_ids", [])
            and not any(
                other != card and card_value(other) == value
                for other in player.cards
            )
            for house in self.houses
        )

    @staticmethod
    def _sum_possible(values, target):
        possible = {0}
        for value in values:
            possible |= {subtotal + value for subtotal in tuple(possible) if subtotal + value <= target}
        return target in possible

    @staticmethod
    def _partitionable(values, target):
        if not values or target <= 0 or sum(values) % target:
            return False
        values = sorted(values, reverse=True)
        if values[0] > target:
            return False
        bins = [0] * (sum(values) // target)

        def place(index):
            if index == len(values):
                return all(value == target for value in bins)
            seen = set()
            for bin_index, total in enumerate(bins):
                if total in seen or total + values[index] > target:
                    continue
                seen.add(total)
                bins[bin_index] += values[index]
                if place(index + 1):
                    return True
                bins[bin_index] -= values[index]
                if total == 0:
                    break
            return False

        return place(0)

    def _can_build_house(self, player, house_value):
        existing = next((item for item in self.houses if item["value"] == house_value), None)
        if existing and existing["cemented"]:
            return False
        if existing is None and len(self.houses) >= 2:
            return False
        for card in player.cards:
            if not any(
                card_value(keeper) == house_value
                for keeper in player.cards
                if keeper != card
            ):
                continue
            needed = house_value - card_value(card)
            if needed == 0 or (
                needed > 0
                and self._sum_possible(
                    (card_value(item) for item in self.floor), needed
                )
            ):
                return True
        return False

    def _advance_turn(self):
        self.current_player_index = (self.current_player_index + 1) % len(self.players)
        self._advance_if_empty()

    def _advance_if_empty(self):
        for offset in range(len(self.players)):
            index = (self.current_player_index + offset) % len(self.players)
            if self.players[index].cards:
                self.current_player_index = index
                return
        if self._deal_next_1v1_packet():
            return
        self._finish_deal()

    def _finish_deal(self):
        if self.floor or self.houses:
            team = self.last_capturing_team if self.last_capturing_team is not None else 0
            leftovers = list(self.floor)
            for house in self.houses:
                leftovers.extend(house["cards"])
            self.team_captures[team].extend(leftovers)
            self.floor.clear()
            self.houses.clear()
        for team in (0, 1):
            points = sum(card_points(card) for card in self.team_captures[team])
            points += self._seep_points(team)
            self.hand_scores[team] = points
            self.team_scores[team] += points
        difference = self.team_scores[0] - self.team_scores[1]
        if self.hand_scores[0] < 20:
            self.winner_team = 1
        elif self.hand_scores[1] < 20:
            self.winner_team = 0
        else:
            self.winner_team = 0 if difference >= 100 else 1 if difference <= -100 else None
        if self.winner_team is not None:
            self.status = "baazi_complete"
            khoti = self.hand_scores[1 - self.winner_team] < 20
            self.baazi_outcome = {
                "winner_team": self.winner_team,
                "reason": "khoti" if khoti else "100-point lead",
                "team_scores": dict(self.team_scores),
                "hand_number": self.hand_number,
                "deal_stage": self.deal_stage,
            }
            self.baazi_history.append({
                "baazi_number": self.baazi_number,
                "winner_team": self.winner_team,
                "reason": self.baazi_outcome["reason"],
                "team_scores": dict(self.team_scores),
                "first_hand": self.baazi_started_hand,
                "last_hand": self.hand_number,
            })
            self.dealer_selection_kind = "baazi"
            self.dealer_selection_teams = [1 - self.winner_team]
        else:
            self.status = "hand_complete"
            if self.hand_scores[0] == self.hand_scores[1]:
                self.dealer_selection_kind = "mutual"
                self.dealer_selection_teams = [0, 1]
            else:
                self.dealer_selection_kind = "team"
                self.dealer_selection_teams = [
                    0 if self.hand_scores[0] < self.hand_scores[1] else 1
                ]
        self.dealer_votes = {team: None for team in self.dealer_selection_teams}
        self.dealer_selection_started_at = time.time()
        self.deal_history.append({
            "hand_number": self.hand_number,
            "baazi_number": self.baazi_number,
            "hand_scores": dict(self.hand_scores),
            "team_scores": dict(self.team_scores),
            "sweeps": list(self.sweeps),
        })
        self._record("hand_complete", scores=dict(self.hand_scores), totals=dict(self.team_scores))

    def submit_dealer_vote(self, team, player_id):
        if self.status not in ("hand_complete", "baazi_complete"):
            raise RuntimeError("There is no completed Seep deal to advance from.")
        if team not in self.dealer_selection_teams:
            raise PermissionError("Your team is not selecting the next dealer.")
        player_index = next(
            (index for index, player in enumerate(self.players) if player.id == player_id),
            None,
        )
        if player_index is None:
            raise ValueError("Choose a player at this Seep table.")
        if (
            self.dealer_selection_kind != "mutual"
            and self._team(player_index) != team
        ):
            raise ValueError("The next dealer must be from the selecting team.")
        self.dealer_votes[team] = player_id
        self._record("dealer_vote", team=team, player_id=player_id)

        if self.dealer_selection_kind == "mutual":
            votes = [self.dealer_votes.get(item) for item in (0, 1)]
            if not votes[0] or votes[0] != votes[1]:
                return False
            dealer_id = votes[0]
        else:
            dealer_id = self.dealer_votes[team]
        dealer_index = next(
            index for index, player in enumerate(self.players) if player.id == dealer_id
        )
        if self.status == "baazi_complete":
            self._start_next_baazi(dealer_index)
        else:
            self.dealer_index = dealer_index
            self._start_deal()
        return True

    def _start_next_baazi(self, dealer_index):
        self.baazi_number += 1
        self.baazi_started_hand = self.hand_number + 1
        self.team_scores = {0: 0, 1: 0}
        self.hand_scores = {0: 0, 1: 0}
        self.winner_team = None
        self.baazi_outcome = None
        self.dealer_selection_kind = None
        self.dealer_selection_teams.clear()
        self.dealer_votes.clear()
        self.dealer_index = dealer_index
        self._record("baazi_started", baazi_number=self.baazi_number, dealer_id=self.players[dealer_index].id)
        self._start_deal()

    @property
    def current_player(self):
        return self.players[self.current_player_index]

    def _record(self, event_type, **details):
        self.turn_started_at = time.time()
        self.event_log.append({"type": event_type, "at": self.turn_started_at, **details})

    def _live_scores(self):
        """Match totals plus points captured so far in the deal in progress."""
        if self.status in ("hand_complete", "baazi_complete", "finished"):
            return dict(self.team_scores)
        return {
            team: self.team_scores[team]
            + sum(card_points(card) for card in self.team_captures[team])
            + self._seep_points(team)
            for team in (0, 1)
        }

    def _seep_points(self, team):
        return sum(
            sweep.get("bonus", 0) - sweep.get("penalty", 0)
            for sweep in self.sweeps
            if sweep["team"] == team
        )

    def _live_hand_scores(self):
        if self.status in ("hand_complete", "baazi_complete", "finished"):
            return dict(self.hand_scores)
        return {
            team: sum(card_points(card) for card in self.team_captures[team])
            + self._seep_points(team)
            for team in (0, 1)
        }

    def _public_floor(self, player):
        cards = [
            {"id": card, "kind": "card", "card": card, "value": card_value(card)}
            for card in self.floor
        ]
        for house in self.houses:
            owner_ids = house.get("owner_ids", [])
            own_team = self._team(self.players.index(player)) if player else None
            partner_owned = bool(
                player
                and any(
                    owner_id != player.id
                    and self._team(index) == own_team
                    for owner_id in owner_ids
                    for index, owner in enumerate(self.players)
                    if owner.id == owner_id
                )
            )
            cards.append({
                "id": house["id"],
                "kind": "house",
                "value": house["value"],
                "cemented": house["cemented"],
                "group_count": len(
                    house.get("groups", [house["cards"]])
                ),
                "owner_team": next(
                    (
                        self._team(index)
                        for owner_id in owner_ids
                        for index, owner in enumerate(self.players)
                        if owner.id == owner_id
                    ),
                    None,
                ),
                "own_house": bool(player and player.id in owner_ids),
                "partner_owned": partner_owned,
            })
        return cards

    def public_state(self, player_id=None):
        player = next((item for item in self.players if item.id == player_id), None)
        if player_id is not None and player is None:
            raise PermissionError("You are not a player at this Seep table.")
        current = self.current_player if self.status in ("bidding", "opening", "playing") else None
        available_actions = []
        if player and current and current.id == player.id:
            available_actions = (
                ["bid"]
                if self.status == "bidding"
                else ["capture", "build", "break", "throw"]
            )
        return {
            "status": self.status,
            "mode": self.mode,
            "hand_number": self.hand_number,
            "baazi_number": self.baazi_number,
            "current_player_id": current.id if current else None,
            "bidder_id": self.players[self.bidder_index].id,
            "bid_value": self.bid_value,
            "bid_options": (
                sorted({card_value(card) for card in player.cards if card_value(card) >= 9})
                if player and self.status == "bidding" and current and player.id == current.id
                else []
            ),
            "your_hand": list(player.cards) if player else None,
            "floor": [] if self.status == "bidding" else self._public_floor(player),
            "players": [
                {
                    "id": item.id,
                    "name": item.name,
                    "team": self._team(index),
                    "is_current": bool(current and item.id == current.id),
                }
                for index, item in enumerate(self.players)
            ],
            "team_scores": dict(self.team_scores),
            "hand_scores": dict(self.hand_scores),
            "live_hand_scores": self._live_hand_scores(),
            "live_scores": self._live_scores(),
            "team_captures": {
                team: {"count": len(cards), "points": sum(card_points(card) for card in cards)}
                for team, cards in self.team_captures.items()
            },
            "sweeps": list(self.sweeps),
            "winner_team": self.winner_team,
            "baazi_outcome": self.baazi_outcome,
            "baazi_history": list(self.baazi_history),
            "dealer_selection": (
                {
                    "kind": self.dealer_selection_kind,
                    "eligible_teams": list(self.dealer_selection_teams),
                    "votes": dict(self.dealer_votes),
                    "started_at": self.dealer_selection_started_at,
                }
                if self.dealer_selection_kind
                else None
            ),
            "available_actions": available_actions,
            "recent_events": self.event_log[-16:],
            "last_move": self.last_move,
            "turn_seconds": self.turn_seconds,
            "turn_seconds_left": (
                max(0, round(self.turn_seconds - (time.time() - self.turn_started_at)))
                if current and self.turn_started_at
                else None
            ),
        }