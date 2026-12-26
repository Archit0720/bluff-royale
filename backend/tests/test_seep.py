import random

import pytest

from bluff_game.bot_strategies import think_seconds
from bluff_game.seep import SeepGame, SeepPlayer, card_points, card_value


def make_game(mode="1v1", seed=7):
    count = 2 if mode == "1v1" else 4
    players = [SeepPlayer(f"p{index}", f"Player {index + 1}") for index in range(count)]
    game = SeepGame(players, mode)
    game.start(seed)
    return game


def test_bot_turn_delays_stay_within_human_pacing_window():
    assert all(
        3.0 <= think_seconds(random.Random(seed)) <= 4.0
        for seed in range(100)
    )


def finish_opening(game):
    bidder = game.current_player
    bid = max(card_value(card) for card in bidder.cards if card_value(card) >= 9)
    game.bid(bidder.id, bid)
    bid_card = next(card for card in bidder.cards if card_value(card) == bid)
    bidder.cards.remove(bid_card)
    game.floor.append(bid_card)
    game.plays_this_deal += 1
    game.status = "playing"
    game._deal_remaining_cards()
    game.current_player_index = (game.bidder_index + 1) % len(game.players)
    game._advance_if_empty()


def all_cards(game):
    cards = [card for player in game.players for card in player.cards]
    cards.extend(game.floor)
    cards.extend(card for house in game.houses for card in house["cards"])
    cards.extend(card for capture in game.team_captures.values() for card in capture)
    return cards


@pytest.mark.parametrize(
    ("mode", "counts"),
    [("1v1", [11, 12]), ("2v2", [11, 12, 12, 12])],
)
def test_opening_bid_deals_first_packet_without_exposing_other_hands(mode, counts):
    game = make_game(mode)
    assert game.public_state()["floor"] == []
    finish_opening(game)

    assert game.status == "playing"
    assert sorted(len(player.cards) for player in game.players) == sorted(counts)
    if mode == "1v1":
        assert game.deal_stage == 1
        assert len(game.pending_deck) == 24
    else:
        assert game.deal_stage == 2
        assert game.pending_deck == []
    cards = all_cards(game) + game.pending_deck
    assert len(cards) == 52
    assert len(set(cards)) == 52
    spectator = game.public_state()
    assert spectator["your_hand"] is None
    assert all("cards" not in player for player in spectator["players"])


def test_1v1_deals_second_packet_only_after_first_packet_is_exhausted():
    game = make_game("1v1")
    finish_opening(game)
    first_packet = [card for player in game.players for card in player.cards]
    assert sorted(len(player.cards) for player in game.players) == [11, 12]

    for player in game.players:
        player.cards.clear()
    game._advance_if_empty()

    second_packet = [card for player in game.players for card in player.cards]
    assert game.deal_stage == 2
    assert sorted(len(player.cards) for player in game.players) == [12, 12]
    assert len(set(first_packet + second_packet + game.floor)) == 52
    assert game.pending_deck == []


def test_public_house_state_exposes_team_for_blue_red_table_styling():
    game = make_game("2v2")
    game.status = "playing"
    game.houses = [{
        "id": "house-9",
        "value": 9,
        "cards": ["4C", "5S"],
        "groups": [["4C", "5S"]],
        "owner_ids": ["p0"],
        "owners": [0],
        "cemented": False,
    }]

    floor = game.public_state("p2")["floor"]
    house = next(item for item in floor if item["kind"] == "house")

    assert house["owner_team"] == 0
    assert house["partner_owned"] is True


def test_all_card_points_total_one_hundred():
    deck = [f"{rank}{suit}" for suit in "CDHS" for rank in ("A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K")]
    assert sum(card_points(card) for card in deck) == 100


def test_build_house_then_capture_it_with_matching_card():
    game = make_game("2v2")
    finish_opening(game)
    game.status = "playing"
    game.players[0].cards = ["4C", "9D"]
    game.players[1].cards = ["9H", "2C"]
    game.players[2].cards = []
    game.players[3].cards = []
    game.floor = ["5S"]
    game.houses = []
    game.current_player_index = 0
    game.team_captures = {0: [], 1: []}
    game.sweeps = []
    game.plays_this_deal = 0

    game.act("p0", "build", "4C", ["5S"], 9)
    house = game.houses[0]
    assert house["value"] == 9
    assert house["cards"] == ["4C", "5S"]
    assert game.players[0].cards == ["9D"]

    game.act("p1", "capture", "9H", [house["id"]])
    assert game.houses == []
    assert set(game.team_captures[1]) == {"4C", "5S", "9H"}
    assert game.sweeps[-1]["bonus"] == 50


def test_sweep_on_first_play_gets_twenty_five_points():
    game = make_game("1v1")
    finish_opening(game)
    game.status = "playing"
    game.players[0].cards = ["5C", "2H"]
    game.players[1].cards = ["AD"]
    game.floor = ["2C", "3D"]
    game.houses = []
    game.current_player_index = 0
    game.team_captures = {0: [], 1: []}
    game.sweeps = []
    game.plays_this_deal = 0

    game.act("p0", "capture", "5C", ["2C", "3D"])

    assert game.sweeps == [{"team": 0, "player_id": "p0", "bonus": 25}]


def test_third_team_seep_per_deal_withholds_bonus_and_deducts_one_hundred_points():
    game = make_game("2v2")
    finish_opening(game)
    game.status = "playing"
    game.players[0].cards = ["2H", "3H"]
    game.players[2].cards = ["4D", "5D"]
    game.floor = ["2C"]
    game.houses = []
    game.team_captures = {0: [], 1: []}
    game.sweeps = []
    game.plays_this_deal = 1

    game._capture(game.players[0], "2H", ["2C"])
    game.floor = ["4C"]
    game._capture(game.players[2], "4D", ["4C"])
    game.floor = ["3C"]
    game._capture(game.players[0], "3H", ["3C"])

    assert game.sweeps == [
        {"team": 0, "player_id": "p0", "bonus": 50},
        {"team": 0, "player_id": "p2", "bonus": 50},
        {"team": 0, "player_id": "p0", "bonus": 0, "penalty": 100},
    ]
    assert game._live_hand_scores()[0] == 0
    assert game._live_scores()[0] == game.team_scores[0]


def test_house_requires_a_matching_keeper_card():
    game = make_game("1v1")
    finish_opening(game)
    game.status = "playing"
    game.players[0].cards = ["4C"]
    game.floor = ["5S"]
    game.current_player_index = 0

    with pytest.raises(ValueError, match="Keep a card matching"):
        game.act("p0", "build", "4C", ["5S"], 9)


def test_live_scores_update_when_a_capture_is_made():
    game = make_game()
    game.status = "playing"
    game.players[0].cards = ["10S", "2C"]
    game.players[1].cards = ["AD"]
    game.floor = ["10D", "AC"]
    game.houses = []
    game.team_scores = {0: 12, 1: 8}
    game.team_captures = {0: [], 1: []}
    game.current_player_index = 0

    game.act("p0", "capture", "10S", ["10D"])

    state = game.public_state("p0")
    assert state["live_hand_scores"] == {0: 16, 1: 0}
    assert state["live_scores"] == {0: 28, 1: 8}


def test_building_is_blocked_for_pakka_houses_and_after_two_house_values():
    game = make_game("2v2")
    finish_opening(game)
    game.status = "playing"
    game.players[0].cards = ["4C", "9D"]
    game.floor = ["5S"]
    game.houses = [{
        "id": "pakka-9",
        "value": 9,
        "cards": ["3C", "6D"],
        "groups": [["3C", "6D"], ["4H", "5H"]],
        "owner_ids": ["p1"],
        "owners": [1],
        "cemented": True,
    }]
    game.current_player_index = 0

    with pytest.raises(ValueError, match="Pakka house"):
        game.act("p0", "build", "4C", ["5S"], 9)

    game.players[0].cards = ["4C", "11D"]
    game.houses = [
        {"id": "house-9", "value": 9, "cards": ["9C"], "owner_ids": ["p1"], "owners": [1], "cemented": False},
        {"id": "house-10", "value": 10, "cards": ["10C"], "owner_ids": ["p2"], "owners": [0], "cemented": False},
    ]
    game.floor = ["7S"]
    with pytest.raises(ValueError, match="At most two"):
        game.act("p0", "build", "4C", ["7S"], 11)


def test_partner_can_support_an_existing_house():
    game = make_game("2v2")
    finish_opening(game)
    game.status = "playing"
    game.players[0].cards = ["9C"]
    game.players[1].cards = ["2C"]
    game.players[2].cards = ["4D"]
    game.players[3].cards = ["3C"]
    game.floor = ["5D"]
    game.houses = [{
        "id": "partner-9",
        "value": 9,
        "cards": ["4C", "5S"],
        "groups": [["4C", "5S"]],
        "owner_ids": ["p0"],
        "owners": [0],
        "supporters": [],
        "cemented": False,
    }]
    game.current_player_index = 2

    game.act("p2", "build", "4D", ["5D"], 9)

    assert game.houses[0]["cemented"] is True
    assert game.houses[0]["supporters"] == ["p2"]
    assert len(game.houses[0]["groups"]) == 2


def test_last_matching_card_is_reserved_for_capturing_own_house():
    game = make_game()
    game.status = "playing"
    game.players[0].cards = ["9C"]
    game.players[1].cards = ["2D"]
    game.floor = []
    game.houses = [{
        "id": "own-9",
        "value": 9,
        "cards": ["4D", "5S"],
        "groups": [["4D", "5S"]],
        "owner_ids": ["p0"],
        "owners": [0],
        "cemented": False,
    }]
    game.team_captures = {0: [], 1: []}
    game.current_player_index = 0

    with pytest.raises(ValueError, match="last matching card"):
        game.act("p0", "throw", "9C")

    game.act("p0", "capture", "9C", ["own-9"])

    assert game.houses == []
    assert set(game.team_captures[0]) == {"4D", "5S", "9C"}


def test_seep_auto_play_can_break_a_legal_house():
    game = make_game("2v2")
    game.status = "playing"
    game.players[0].cards = ["2C", "KC"]
    game.players[1].cards = ["3H"]
    game.players[2].cards = []
    game.players[3].cards = []
    game.floor = []
    game.houses = [{
        "id": "opponent-11",
        "value": 11,
        "cards": ["JC"],
        "owner_ids": ["p1"],
        "owners": [1],
        "cemented": False,
    }]
    game.current_player_index = 0

    game.auto_play()

    assert game.last_move["kind"] == "break"
    assert game.houses[0]["value"] == 13
    assert game.houses[0]["owner_ids"] == ["p0"]


def test_khoti_overrides_an_existing_hundred_point_total():
    game = make_game()
    deck = [
        f"{rank}{suit}"
        for suit in "CDHS"
        for rank in ("A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K")
    ]
    game.team_captures = {
        0: ["2S"],
        1: [card for card in deck if card != "2S"],
    }
    game.team_scores = {0: 99, 1: 0}
    game.players[0].cards = []
    game.players[1].cards = []
    game.floor = []
    game.houses = []
    game.sweeps = []

    game._finish_deal()

    assert game.hand_scores == {0: 2, 1: 98}
    assert game.team_scores == {0: 101, 1: 98}
    assert game.winner_team == 1
    assert game.status == "baazi_complete"


def test_next_baazi_resets_scores_and_uses_losing_team_dealer_choice():
    game = make_game()
    deck = [
        f"{rank}{suit}"
        for suit in "CDHS"
        for rank in ("A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K")
    ]
    team_zero_cards = []
    team_zero_points = 0
    team_one_cards = []
    for card in deck:
        if team_zero_points < 50:
            team_zero_cards.append(card)
            team_zero_points += card_points(card)
        else:
            team_one_cards.append(card)
    game.team_scores = {0: 100, 1: 0}
    game.team_captures = {0: team_zero_cards, 1: team_one_cards}
    game.players[0].cards = []
    game.players[1].cards = []
    game.floor = []
    game.houses = []
    game.sweeps = []

    game._finish_deal()

    assert game.status == "baazi_complete"
    assert game.winner_team == 0
    assert game.dealer_selection_teams == [1]
    assert game.submit_dealer_vote(1, "p1")
    assert game.status == "bidding"
    assert game.baazi_number == 2
    assert game.team_scores == {0: 0, 1: 0}
    assert game.dealer_index == 1
    assert len(game.baazi_history) == 1


def test_legacy_finished_seep_snapshot_migrates_to_baazi_selection():
    game = make_game()
    game.status = "finished"
    game.winner_team = 0
    game.team_scores = {0: 120, 1: 20}
    game.hand_scores = {0: 60, 1: 40}
    state = game.__dict__.copy()
    for name in (
        "baazi_number",
        "baazi_started_hand",
        "baazi_history",
        "baazi_outcome",
        "dealer_selection_kind",
        "dealer_selection_teams",
        "dealer_votes",
        "dealer_selection_started_at",
    ):
        state.pop(name)

    restored = object.__new__(SeepGame)
    restored.__setstate__(state)

    assert restored.status == "baazi_complete"
    assert restored.dealer_selection_kind == "baazi"
    assert restored.dealer_selection_teams == [1]
    assert restored.baazi_history[0]["winner_team"] == 0


def test_lower_scoring_team_deals_the_next_ordinary_round():
    game = make_game()
    cards = [
        f"{rank}{suit}"
        for suit in "CDHS"
        for rank in ("A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K")
    ]
    team_zero_cards = []
    points = 0
    team_one_cards = []
    for card in cards:
        if points < 40:
            team_zero_cards.append(card)
            points += card_points(card)
        else:
            team_one_cards.append(card)
    game.team_scores = {0: 0, 1: 0}
    game.team_captures = {0: team_zero_cards, 1: team_one_cards}
    game.players[0].cards = []
    game.players[1].cards = []
    game.floor = []
    game.houses = []
    game.sweeps = []

    game._finish_deal()

    assert game.hand_scores[0] < game.hand_scores[1]
    assert game.dealer_selection_kind == "team"
    assert game.dealer_selection_teams == [0]
    assert game.submit_dealer_vote(0, "p0")
    assert game.status == "bidding"
    assert game.dealer_index == 0


def test_tied_round_requires_both_teams_to_agree_on_a_dealer():
    game = make_game()
    cards = [
        f"{rank}{suit}"
        for suit in "CDHS"
        for rank in ("A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K")
    ]
    subsets = {0: []}
    for card in cards:
        for points, subset in list(subsets.items()):
            total = points + card_points(card)
            if total <= 50 and total not in subsets:
                subsets[total] = subset + [card]
    team_zero_cards = subsets[50]
    team_one_cards = [card for card in cards if card not in team_zero_cards]
    game.team_scores = {0: 0, 1: 0}
    game.team_captures = {0: team_zero_cards, 1: team_one_cards}
    game.players[0].cards = []
    game.players[1].cards = []
    game.floor = []
    game.houses = []
    game.sweeps = []

    game._finish_deal()

    assert game.hand_scores == {0: 50, 1: 50}
    assert game.dealer_selection_kind == "mutual"
    assert game.submit_dealer_vote(0, "p0") is False
    assert game.status == "hand_complete"
    assert game.submit_dealer_vote(1, "p0") is True
    assert game.status == "bidding"
    assert game.dealer_index == 0


def test_opening_throw_is_only_allowed_when_no_capture_or_bid_house_is_possible():
    game = make_game("1v1")
    bidder = game.current_player
    bidder.cards = ["9S", "4C", "2D", "3H"]
    game.floor = ["5D", "AC", "AD", "AH"]
    game.bid(bidder.id, 9)

    with pytest.raises(ValueError, match="Capture or build your bid"):
        game.act(bidder.id, "throw", "9S")

    game = make_game("1v1")
    bidder = game.current_player
    bidder.cards = ["9S", "2C", "3D", "4H"]
    game.floor = ["AC", "AD", "AH", "AS"]
    game.bid(bidder.id, 9)
    game.act(bidder.id, "throw", "9S")

    assert game.status == "playing"


def test_breaking_house_changes_value_and_rejects_protected_houses():
    game = make_game("2v2")
    finish_opening(game)
    game.players[0].cards = ["2C", "KC"]
    game.players[1].cards = []
    game.players[2].cards = []
    game.players[3].cards = []
    game.floor = []
    game.houses = [{
        "id": "ordinary-11",
        "value": 11,
        "cards": ["JC", "5S", "5D"],
        "owners": [1],
        "cemented": False,
    }]
    game.status = "playing"
    game.current_player_index = 0

    game.act("p0", "break", "2C", ["ordinary-11"], 13)

    assert game.houses[0]["value"] == 13
    assert game.houses[0]["owners"] == [0]
    assert game.houses[0]["cemented"] is False
    assert "2C" in game.houses[0]["cards"]

    for protected in (
        {"id": "cemented-11", "value": 11, "cards": ["JC"], "owners": [1], "cemented": True},
        {"id": "own-11", "value": 11, "cards": ["JC"], "owners": [0], "cemented": False},
    ):
        blocked = make_game("2v2")
        finish_opening(blocked)
        blocked.players[0].cards = ["2C", "KC"]
        blocked.players[1].cards = []
        blocked.players[2].cards = []
        blocked.players[3].cards = []
        blocked.floor = []
        blocked.houses = [protected]
        blocked.status = "playing"
        blocked.current_player_index = 0
        with pytest.raises(ValueError):
            blocked.act("p0", "break", "2C", [protected["id"]], 13)


def test_capture_takes_all_compatible_groups_and_sweeps_the_floor():
    game = make_game("1v1")
    game.status = "playing"
    game.players[0].cards = ["5C", "2H"]
    game.players[1].cards = ["3H"]
    game.floor = ["2C", "3D", "AH", "4S"]
    game.houses = []
    game.team_captures = {0: [], 1: []}
    game.current_player_index = 0
    game.hand_number = 2
    game.plays_this_deal = 1
    floor_ids = list(game.floor)

    with pytest.raises(ValueError, match="every available"):
        game.act("p0", "capture", "5C", ["2C", "3D"])

    game.act("p0", "capture", "5C", floor_ids)

    assert game.floor == []
    assert set(game.team_captures[0]) == {"5C", *floor_ids}
    assert game.sweeps[-1]["bonus"] == 50

def test_seep_room_survives_store_restart(tmp_path):
    import asyncio

    from sqlalchemy import create_engine

    from bluff_game.api.seep_manager import SeepManager
    from bluff_game.storage.room_store import SnapshotRoomStore

    engine = create_engine(f"sqlite:///{tmp_path / 'rooms.sqlite'}")

    async def scenario():
        first = SeepManager(SnapshotRoomStore(engine), history=None)
        room, _ = await first.create("user-1", "Host")
        second = SeepManager(SnapshotRoomStore(engine), history=None)
        await first.store.flusher
        restored = await second.get(room.id)
        assert restored.creator_id == "user-1"
        assert restored.players[0].name == "Host"

    asyncio.run(scenario())


def test_seep_auto_play_after_turn_timeout_keeps_game_legal():
    import random

    from bluff_game.seep import SeepGame, SeepPlayer

    for seed in range(25):
        game = SeepGame([SeepPlayer("a", "A"), SeepPlayer("b", "B")], "1v1", turn_seconds=1)
        game.start(seed=seed)
        for _ in range(200):
            if game.status not in ("bidding", "opening", "playing"):
                break
            game.turn_started_at -= 5
            assert game.auto_play_if_expired()
            assert game.last_move["auto"] is True
        assert game.status in ("hand_complete", "baazi_complete", "finished")


def test_seep_rematch_resets_finished_match(tmp_path):
    import asyncio

    from sqlalchemy import create_engine

    from bluff_game.api.seep_manager import SeepManager
    from bluff_game.storage.room_store import SnapshotRoomStore

    engine = create_engine(f"sqlite:///{tmp_path / 'rematch.sqlite'}")

    async def scenario():
        manager = SeepManager(SnapshotRoomStore(engine), history=None)
        room, _ = await manager.create("host", "Host")
        await manager.join(room.id, "guest", "Guest")
        await manager.start(room.id, "host", "1v1")
        room = await manager.get(room.id)
        room.game.status = "finished"
        room.game.winner_team = 0
        await manager.save(room)
        again = await manager.rematch(room.id, "host")
        assert again.game.status == "bidding"
        assert again.game.hand_number == 1

    asyncio.run(scenario())
