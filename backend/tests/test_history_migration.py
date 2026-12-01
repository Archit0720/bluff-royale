from sqlalchemy import create_engine, inspect, text

from bluff_game.history import History


def test_history_migrates_existing_user_and_match_tables(tmp_path):
    database = tmp_path / "legacy.sqlite"
    engine = create_engine(f"sqlite:///{database}")
    with engine.begin() as connection:
        connection.execute(
            text(
                "CREATE TABLE users ("
                "id VARCHAR(36) PRIMARY KEY, "
                "google_sub VARCHAR(255) NOT NULL, "
                "email VARCHAR(320) NOT NULL, "
                "display_name VARCHAR(120) NOT NULL DEFAULT 'Player', "
                "picture VARCHAR(2048))"
            )
        )
        connection.execute(
            text(
                "CREATE TABLE matches ("
                "id INTEGER PRIMARY KEY, "
                "room_code VARCHAR(12) NOT NULL, "
                "started_at DATETIME NOT NULL, "
                "finished_at DATETIME NOT NULL, "
                "players_json TEXT NOT NULL, "
                "standings_json TEXT NOT NULL)"
            )
        )
        connection.execute(
            text(
                "INSERT INTO users (id, google_sub, email, display_name) "
                "VALUES ('legacy-user', 'legacy-sub', 'legacy@example.test', 'Legacy')"
            )
        )
    engine.dispose()

    history = History(f"sqlite:///{database.as_posix()}")
    with history.engine.connect() as connection:
        user_columns = {
            column["name"]
            for column in inspect(connection).get_columns("users")
        }
        match_columns = {
            column["name"]
            for column in inspect(connection).get_columns("matches")
        }
        friend_code = connection.execute(
            text("SELECT friend_code FROM users WHERE id = 'legacy-user'")
        ).scalar_one()

    assert "status" in user_columns
    assert "friend_code" in user_columns
    assert len(friend_code) == 12
    assert {"game_type", "game_data_json"} <= match_columns
