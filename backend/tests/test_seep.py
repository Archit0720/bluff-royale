import pytest

from bluff_game.seep import SeepGame, SeepPlayer, card_points, card_value


def make_game(mode="1v1", seed=7):
    count = 2 if mode == "1v1" else 4
    players = [SeepPlayer(f"p{index}", f"Player {index + 1}") for index in range(count)]
    game = SeepGame(players, mode)
    game.start(seed)
    return game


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
    [("1v1", [23, 24]), ("2v2", [11, 12, 12, 12])],
)
def test_opening_bid_distributes_full_deck_without_exposing_other_hands(mode, counts):
    game = make_game(mode)
    finish_opening(game)

    assert game.status == "playing"
    assert sorted(len(player.cards) for player in game.players) == sorted(counts)
    cards = all_cards(game)
    assert len(cards) == 52
    assert len(set(cards)) == 52
    spectator = game.public_state()
    assert spectator["your_hand"] is None
    assert all("cards" not in player for player in spectator["players"])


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


def test_house_requires_a_matching_keeper_card():
    game = make_game("1v1")
    finish_opening(game)
    game.status = "playing"
    game.players[0].cards = ["4C"]
    game.floor = ["5S"]
    game.current_player_index = 0

    with pytest.raises(ValueError, match="Keep a card matching"):
        game.act("p0", "build", "4C", ["5S"], 9)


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
        assert game.status in ("hand_complete", "finished")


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
