from types import SimpleNamespace

from bluff_game.bot_strategies import bluff_decide
from bluff_game.card import Card, Rank, Suit
from bluff_game.player import Player


class FixedRandom:
    @staticmethod
    def uniform(_low, _high):
        return 0

    @staticmethod
    def random():
        return 0.99


def test_bluff_bot_cools_down_after_its_own_recent_challenge(monkeypatch):
    bot = Player(
        "bot",
        "Bot",
        hand=[Card(rank, Suit.CLUBS) for rank in (Rank.TWO, Rank.THREE, Rank.FOUR, Rank.FIVE)],
        is_bot=True,
    )
    claimant = Player("claimant", "Claimant", hand=[Card(Rank.SIX, Suit.HEARTS)] * 5)
    game = SimpleNamespace(
        available_actions=lambda _player_id: ["challenge", "skip"],
        current_rank=Rank.ACE,
        last_play=SimpleNamespace(
            cards=[Card(Rank.ACE, Suit.SPADES)],
            claimed_rank=Rank.ACE,
            player_id=claimant.id,
        ),
        get_player=lambda _player_id: claimant,
        active_players=[bot, claimant],
        event_log=[],
        pile=[],
    )
    monkeypatch.setattr("bluff_game.bot_strategies.bluff_challenge_probability", lambda _game, _player: 0.65)

    assert bluff_decide(game, bot, "cautious", FixedRandom())[0] == "challenge"

    game.event_log.append({"type": "challenge", "challenger_id": bot.id})
    assert bluff_decide(game, bot, "cautious", FixedRandom())[0] == "skip"
