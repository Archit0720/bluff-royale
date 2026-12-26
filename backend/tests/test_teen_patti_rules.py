from bluff_game.teen_patti import TeenPattiGame, TeenPattiPlayer


def test_hand_keeps_players_without_entry_ante_visible_as_folded():
    players = [
        TeenPattiPlayer("one", "One"),
        TeenPattiPlayer("out", "Out", coins=0),
        TeenPattiPlayer("two", "Two"),
    ]
    game = TeenPattiGame(players)

    game.start(seed=3)

    eliminated = next(player for player in game.players if player.id == "out")
    assert len(game.players) == 3
    assert eliminated.folded and eliminated.eliminated
    assert eliminated.cards == ()
    assert eliminated.contributed == 0
    assert game.pot == 2


def test_player_who_cannot_cover_chaal_is_automatically_folded():
    players = [TeenPattiPlayer("one", "One"), TeenPattiPlayer("two", "Two")]
    game = TeenPattiGame(players)
    game.start(seed=3)
    actor = game.current_player
    next_player = game._next_active_after(game.current_player_index)
    next_player.coins = 0

    game.act(actor.id, "chaal")

    assert next_player.folded
    assert game.status == "finished"
    assert game.winner_id == actor.id
    assert any(
        event["type"] == "auto_fold"
        and event["player_id"] == next_player.id
        and event["reason"] == "insufficient_coins"
        for event in game.event_log
    )
