"""Decision logic for computer-controlled seats.

Each `*_decide` function only inspects what a human at that seat could see
(their own hand plus public table state) and returns the move to make.
"""

import copy
import random
from collections import Counter
from math import comb

from .card import Rank
from .teen_patti import (
    MAX_BLIND_PLAYS,
    MAX_SHOW_DECLINES,
    MAX_TOP_UPS,
    RANK_VALUES,
    hand_strength,
)

SKILL_NOISE = {"cautious": 0.07, "balanced": 0.09, "bold": 0.1, "calculated": 0.04}


# ---------------------------------------------------------------- timing

def think_seconds(rng: random.Random, skill: str = "balanced", weight: float = 1.0) -> float:
    """How long a seat 'thinks' before acting; keeps the table feeling human."""
    base = rng.uniform(1.5, 3.6) * weight
    if skill == "calculated":
        base += rng.uniform(0.2, 0.9)
    elif skill == "bold":
        base -= rng.uniform(0.0, 0.5)
    if rng.random() < 0.12:
        base += rng.uniform(1.2, 2.6)  # the occasional long pause
    return max(1.1, base)


# ------------------------------------------------------------------ bluff

def _hypergeom_at_least(population: int, successes: int, draws: int, need: int) -> float:
    if need <= 0:
        return 1.0
    successes = max(0, min(successes, population))
    draws = max(0, min(draws, population))
    if need > successes or need > draws or population <= 0:
        return 0.0
    total = comb(population, draws)
    if total == 0:
        return 0.0
    probability = 0.0
    for hit in range(need, min(successes, draws) + 1):
        probability += comb(successes, hit) * comb(population - successes, draws - hit) / total
    return min(1.0, max(0.0, probability))


def bluff_challenge_probability(game, player) -> float:
    """Estimated chance the latest contribution was a lie, from this seat's view."""
    last = game.last_play
    claimed_count = len(last.cards)
    rank = last.claimed_rank
    copies_total = 4 * game.deck_count
    mine = sum(1 for card in player.hand if card.rank == rank)
    copies_elsewhere = copies_total - mine
    if claimed_count > copies_elsewhere:
        return 1.0
    claimant = game.get_player(last.player_id)
    unseen = (
        sum(p.card_count for p in game.players if p.id != player.id)
        + len(game.pile)
        + len(game.discard_pile)
    )
    hand_before = claimant.card_count + claimed_count
    holds_all = _hypergeom_at_least(unseen, copies_elsewhere, hand_before, claimed_count)
    honest_play = 0.88
    bluff_rate = 0.5
    truth = holds_all * honest_play
    lie = (1 - holds_all) * bluff_rate + holds_all * (1 - honest_play)
    return lie / (truth + lie) if truth + lie else 0.5


def bluff_decide(game, player, skill: str, rng: random.Random):
    actions = game.available_actions(player.id)
    hand = player.hand
    counts = Counter(card.rank for card in hand)
    pile = len(game.pile)

    if "challenge" in actions and game.last_play is not None:
        lie = bluff_challenge_probability(game, player)
        claimant = game.get_player(game.last_play.player_id)
        threshold = {"cautious": 0.6, "balanced": 0.5, "bold": 0.42, "calculated": 0.5}[skill]
        if claimant.card_count == 0:
            threshold -= 0.2  # their final play decides the match
        elif claimant.card_count <= 2:
            threshold -= 0.07
        if len(hand) <= 3:
            threshold += 0.08  # taking the pile now would hurt
        if pile <= 2:
            threshold -= 0.05
        if lie >= 0.999 or lie > threshold + rng.uniform(-0.07, 0.07):
            return ("challenge",)

    rank = game.current_rank
    if rank is None:
        rank = _starting_rank(hand, counts, skill, rng)
    matching = [i for i, card in enumerate(hand) if card.rank == rank]
    junk = [i for i, card in enumerate(hand) if card.rank != rank]

    if matching:
        count = len(matching)
        goes_out = count == len(hand)
        if not goes_out and count > 2 and rng.random() < 0.45:
            count = rng.randint(2, count)  # sometimes hold a pair back
        chosen = matching[:count]
        if (
            not goes_out
            and junk
            and len(hand) >= 9
            and rng.random() < {"cautious": 0.05, "balanced": 0.14, "bold": 0.3, "calculated": 0.18}[skill]
            and pile <= 8
        ):
            chosen = chosen + [_pick_junk(hand, junk, counts, rng)]
        return ("play", chosen, rank if game.current_rank is None else None)

    # nothing honest to play
    if "close_round" in actions:
        return ("close",)
    can_skip = "skip" in actions
    if not can_skip:
        junk_card = _pick_junk(hand, junk, counts, rng)
        return ("play", [junk_card], rank if game.current_rank is None else None)

    bluff_chance = {"cautious": 0.22, "balanced": 0.38, "bold": 0.56, "calculated": 0.33}[skill]
    if len(hand) >= 10:
        bluff_chance += 0.15
    elif len(hand) <= 3:
        bluff_chance -= 0.1
    if pile >= 8:
        bluff_chance -= 0.2
    elif pile <= 2:
        bluff_chance += 0.08
    others_low = [p for p in game.active_players if p.id != player.id and p.card_count <= 2]
    if others_low:
        bluff_chance -= 0.1
    if rng.random() < bluff_chance:
        count = 2 if len(hand) >= 8 and rng.random() < 0.25 and len(junk) >= 2 else 1
        picks = [_pick_junk(hand, junk, counts, rng)]
        if count == 2:
            rest = [i for i in junk if i not in picks]
            picks.append(rng.choice(rest))
        return ("play", picks, None)
    return ("skip",)


def _starting_rank(hand, counts, skill, rng):
    ranked = sorted(counts.items(), key=lambda item: (-item[1], rng.random()))
    best_count = ranked[0][1]
    options = [rank for rank, count in ranked if count == best_count]
    if skill == "calculated" and best_count == 1:
        # lead with the rank least likely to be challenged later: a card we hold once
        return rng.choice(options)
    return rng.choice(options)


def _pick_junk(hand, junk, counts, rng):
    singles = [i for i in junk if counts[hand[i].rank] == 1]
    pool = singles or junk
    return rng.choice(pool)


# ------------------------------------------------------------ teen patti

def hand_score(cards) -> float:
    """0..1 score of a three-card hand."""
    strength = hand_strength(cards)
    kind = strength[0]
    if kind == 6:
        return 1.0
    if kind == 5:
        return 0.95
    if kind == 4:
        return 0.82 + min(strength[1], 15) / 15 * 0.08
    if kind == 3:
        return 0.62 + strength[1] / 14 * 0.12
    if kind == 2:
        return 0.44 + (strength[1] - 2) / 12 * 0.18
    return 0.06 + strength[1] / 14 * 0.26


def teen_patti_decide(game, player, skill: str, rng: random.Random):
    """Return a single action string for the bot, or None when it must wait."""
    actions = game._available_actions(player)
    if not actions:
        return None
    score = hand_score(player.cards)
    boldness = {"cautious": -0.07, "balanced": 0.0, "bold": 0.09, "calculated": 0.02}[skill]
    bluff_play = rng.random() < {"cautious": 0.05, "balanced": 0.1, "bold": 0.2, "calculated": 0.09}[skill]
    perceived = 0.78 if bluff_play else score
    perceived = min(1.0, max(0.0, perceived + boldness))

    if game.pending_show is not None:
        if player.id != game.pending_show["target_id"]:
            return None
        if "accept_show" not in actions:
            return "decline_show" if "decline_show" in actions else "top_up" if "top_up" in actions else None
        needs_top_up = player.coins < game.pending_show["target_cost"]
        if needs_top_up and "top_up" in actions:
            return "top_up"
        if "decline_show" in actions and perceived < 0.5 and not bluff_play:
            return "decline_show"
        return "accept_show"

    if game.current_player.id != player.id:
        return None

    active = len(game.active_players)
    call = game._call_amount(player)

    # Decide whether to look at the cards.
    if not player.seen:
        stays_blind = (
            player.blind_plays < MAX_BLIND_PLAYS
            and game.current_stake <= 4
            and active >= 3
            and rng.random() < {"cautious": 0.1, "balanced": 0.28, "bold": 0.5, "calculated": 0.2}[skill]
        )
        if not stays_blind and "see" in actions:
            return "see"
        if stays_blind and "chaal" in actions:
            return "chaal"
        if "see" in actions:
            return "see"

    if player.coins < call:
        if "top_up" in actions and (perceived > 0.35 or player.top_ups == 0):
            return "top_up"
        return "fold" if "fold" in actions else None

    expensive = call > max(3, player.coins * 0.42)
    if perceived < 0.3 or (perceived < 0.45 and expensive):
        fold_chance = {"cautious": 0.9, "balanced": 0.74, "bold": 0.5, "calculated": 0.82}[skill]
        if rng.random() < fold_chance and "fold" in actions:
            return "fold"
    if active == 2 and "show" in actions and perceived >= 0.5 and rng.random() < 0.35 + perceived * 0.4:
        return "show"
    if "show" in actions and active >= 3 and perceived >= 0.85 and rng.random() < 0.18:
        return "show"
    if "double" in actions and perceived >= 0.72 and rng.random() < 0.18 + (perceived - 0.72) * 1.4:
        return "double"
    if "chaal" in actions:
        return "chaal"
    if "show" in actions and active == 2:
        return "show"
    return "fold" if "fold" in actions else None


def teen_patti_auto_action(game, player):
    """Safe fallback for a human whose clock ran out."""
    actions = game._available_actions(player)
    if game.pending_show is not None:
        if player.id != game.pending_show["target_id"]:
            return None
        for choice in ("decline_show", "accept_show"):
            if choice in actions:
                return choice
        return "top_up" if "top_up" in actions else None
    if game.current_player.id != player.id:
        return None
    return "fold" if "fold" in actions else None


# ------------------------------------------------------------------- seep

def _seep_card_points(card):
    from .seep import card_points
    return card_points(card)


def seep_bid(game, player, skill, rng):
    from .seep import card_value
    options = sorted({card_value(card) for card in player.cards if card_value(card) >= 9})
    counts = Counter(card_value(card) for card in player.cards)
    best = max(
        options,
        key=lambda value: (counts[value] * 3 - (value - 9) * (0.25 if skill != "bold" else 0.1) + rng.random()),
    )
    return best


def seep_candidates(game, player):
    from .seep import card_value
    loose = [(card, card_value(card)) for card in game.floor]
    team = game.players.index(player) % 2
    candidates = []
    seen = set()

    def add(action, card, ids, house_value=None):
        key = (action, card, tuple(sorted(ids)), house_value)
        if key not in seen:
            seen.add(key)
            candidates.append((action, card, list(ids), house_value))

    opening = game.status == "opening"
    for card in dict.fromkeys(player.cards):
        value = card_value(card)
        ids = game._capture_ids(value)
        if ids:
            add("capture", card, ids)
        targets = [game.bid_value] if opening else [9, 10, 11, 12, 13]
        for target in targets:
            needed = target - value
            if needed > 0:
                group = game._find_subset(loose, needed)
                if group:
                    add("build", card, [item for item, _ in group], target)
        if not opening:
            for house in game.houses:
                if house["cemented"] or team in house["owners"]:
                    continue
                new_value = house["value"] + value
                if 9 <= new_value <= 13:
                    add("break", card, [house["id"]], new_value)
        add("throw", card, [])
    return candidates


def seep_decide(game, player, skill, rng):
    """Return (action, card, floor_ids, house_value) for the current move."""
    from .seep import card_value

    team = game.players.index(player) % 2
    candidates = seep_candidates(game, player)
    scored = []
    for action, card, ids, house_value in candidates:
        trial = copy.deepcopy(game)
        try:
            trial._act(player.id, action, card, ids, house_value)
        except (ValueError, RuntimeError, PermissionError):
            continue
        scored.append((_seep_score(game, trial, player, team, action, card, ids, house_value, skill), action, card, ids, house_value))
    if not scored:
        return None
    noise = {"cautious": 1.4, "balanced": 1.2, "bold": 1.8, "calculated": 0.4}[skill]
    ranked = sorted(scored, key=lambda item: item[0] + rng.gauss(0, noise), reverse=True)
    pick = ranked[0]
    if skill != "calculated" and len(ranked) > 1 and rng.random() < 0.05:
        pick = ranked[1]
    return pick[1:]


def _seep_score(before, after, player, team, action, card, ids, house_value, skill):
    from .seep import card_value

    gained = after.team_captures[team]
    prior = before.team_captures[team]
    new_cards = gained[len(prior):]
    points = sum(_seep_card_points(item) for item in new_cards)
    score = points * 1.0 + len(new_cards) * 0.25
    if len(after.sweeps) > len(before.sweeps):
        score += after.sweeps[-1]["bonus"] * 0.7
    value = card_value(card)
    if action == "throw":
        score -= _seep_card_points(card) * 1.6 + 1.0
        if value >= 9:
            score -= 1.2  # high cards are the ones that anchor houses
        if any(card_value(other) == value for other in after.floor if other != card):
            score += 0.4  # blends into existing floor cards
    elif action == "build":
        house_points = sum(_seep_card_points(item) for item in ids) + _seep_card_points(card)
        score += 4.5 + house_points * 0.35 + (house_value - 8) * 0.2
        score *= {"cautious": 0.85, "balanced": 1.0, "bold": 1.15, "calculated": 1.05}[skill]
        if any(h["cemented"] and h["value"] == house_value for h in after.houses):
            score += 2.0
    elif action == "break":
        taken = next((h for h in before.houses if h["id"] == ids[0]), None)
        house_points = sum(_seep_card_points(item) for item in (taken["cards"] if taken else []))
        score += 5.5 + house_points * 0.6
        score *= {"cautious": 0.85, "balanced": 1.0, "bold": 1.15, "calculated": 1.05}[skill]
    else:
        if new_cards and not after.floor and not after.houses and len(after.sweeps) > len(before.sweeps):
            score += 2.0
    return score
