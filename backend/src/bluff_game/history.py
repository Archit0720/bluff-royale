import json
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import (
    DateTime,
    ForeignKey,
    Integer,
    String,
    Text,
    create_engine,
    func,
    inspect,
    select,
    text,
)
from sqlalchemy.dialects.postgresql import insert as postgresql_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, sessionmaker


class Base(DeclarativeBase):
    pass


class Match(Base):
    __tablename__ = "matches"

    id: Mapped[int] = mapped_column(primary_key=True)
    room_code: Mapped[str] = mapped_column(String(12), index=True)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    players_json: Mapped[str] = mapped_column(Text)
    standings_json: Mapped[str] = mapped_column(Text)
    game_type: Mapped[str] = mapped_column(String(24), default="bluff", server_default="bluff")
    game_data_json: Mapped[str] = mapped_column(Text, default="{}", server_default="{}")


class MatchParticipation(Base):
    __tablename__ = "match_participation"

    match_id: Mapped[int] = mapped_column(ForeignKey("matches.id"), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)


class DailyMetric(Base):
    __tablename__ = "daily_metrics"

    day: Mapped[str] = mapped_column(String(10), primary_key=True)
    name: Mapped[str] = mapped_column(String(32), primary_key=True)
    count: Mapped[int] = mapped_column(Integer, default=0)


def _history_user_id(room, player_id):
    user_id = getattr(room, "seat_users", {}).get(player_id)
    return None if user_id and user_id.startswith("guest_") else user_id


def _history_participant_ids(room):
    return {
        user_id
        for user_id in getattr(room, "seat_users", {}).values()
        if user_id and not user_id.startswith("guest_")
    }


def record_metric_with_session(session, name):
    day = date.today().isoformat()
    values = {"day": day, "name": name, "count": 1}
    dialect = session.get_bind().dialect.name
    if dialect == "sqlite":
        statement = sqlite_insert(DailyMetric).values(**values)
    elif dialect == "postgresql":
        statement = postgresql_insert(DailyMetric).values(**values)
    else:
        raise RuntimeError("Site analytics require SQLite or PostgreSQL.")
    statement = statement.on_conflict_do_update(
        index_elements=[DailyMetric.day, DailyMetric.name],
        set_={"count": DailyMetric.count + 1},
    )
    session.execute(statement)


class History:
    def __init__(self, url):
        from . import auth  # Register authentication tables on the shared metadata.

        args = {"check_same_thread": False} if url.startswith("sqlite") else {}
        self.engine = create_engine(
            url,
            connect_args=args,
            pool_pre_ping=True,
            pool_recycle=240,
        )
        auth.Base.metadata.create_all(self.engine)
        with self.engine.begin() as connection:
            if connection.dialect.name == "postgresql":
                # Existing deployments may have created guest_sessions with the
                # old 36-character limit. Guest IDs are 38 characters long.
                connection.execute(
                    text(
                        "ALTER TABLE guest_sessions ALTER COLUMN guest_id "
                        "TYPE VARCHAR(38)"
                    )
                )
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN IF NOT EXISTS display_name "
                        "VARCHAR(120) NOT NULL DEFAULT 'Player'"
                    )
                )
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN IF NOT EXISTS "
                        "picture VARCHAR(2048)"
                    )
                )
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN IF NOT EXISTS "
                        "avatar_id VARCHAR(32)"
                    )
                )
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN IF NOT EXISTS status "
                        "VARCHAR(80) NOT NULL DEFAULT ''"
                    )
                )
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN IF NOT EXISTS city "
                        "VARCHAR(80) NOT NULL DEFAULT ''"
                    )
                )
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN IF NOT EXISTS friend_code "
                        "VARCHAR(12)"
                    )
                )
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at "
                        "DOUBLE PRECISION"
                    )
                )
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN IF NOT EXISTS banned_at "
                        "DOUBLE PRECISION"
                    )
                )
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN IF NOT EXISTS created_at "
                        "DOUBLE PRECISION"
                    )
                )
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN IF NOT EXISTS username "
                        "VARCHAR(24)"
                    )
                )
                connection.execute(
                    text(
                        "ALTER TABLE users ADD COLUMN IF NOT EXISTS username_set "
                        "BOOLEAN NOT NULL DEFAULT FALSE"
                    )
                )
                connection.execute(
                    text(
                        "ALTER TABLE matches ADD COLUMN IF NOT EXISTS game_type "
                        "VARCHAR(24) NOT NULL DEFAULT 'bluff'"
                    )
                )
                connection.execute(
                    text(
                        "ALTER TABLE matches ADD COLUMN IF NOT EXISTS game_data_json "
                        "TEXT NOT NULL DEFAULT '{}'"
                    )
                )
            else:
                columns = {
                    column["name"]
                    for column in inspect(connection).get_columns("users")
                }
                if "display_name" not in columns:
                    connection.execute(
                        text(
                            "ALTER TABLE users ADD COLUMN display_name "
                            "VARCHAR(120) NOT NULL DEFAULT 'Player'"
                        )
                    )
                if "picture" not in columns:
                    connection.execute(
                        text("ALTER TABLE users ADD COLUMN picture VARCHAR(2048)")
                    )
                if "avatar_id" not in columns:
                    connection.execute(
                        text("ALTER TABLE users ADD COLUMN avatar_id VARCHAR(32)")
                    )
                if "status" not in columns:
                    connection.execute(
                        text(
                            "ALTER TABLE users ADD COLUMN status "
                            "VARCHAR(80) NOT NULL DEFAULT ''"
                        )
                    )
                if "city" not in columns:
                    connection.execute(
                        text(
                            "ALTER TABLE users ADD COLUMN city "
                            "VARCHAR(80) NOT NULL DEFAULT ''"
                        )
                    )
                if "friend_code" not in columns:
                    connection.execute(
                        text("ALTER TABLE users ADD COLUMN friend_code VARCHAR(12)")
                    )
                if "last_seen_at" not in columns:
                    connection.execute(
                        text("ALTER TABLE users ADD COLUMN last_seen_at FLOAT")
                    )
                if "banned_at" not in columns:
                    connection.execute(
                        text("ALTER TABLE users ADD COLUMN banned_at FLOAT")
                    )
                if "created_at" not in columns:
                    connection.execute(
                        text("ALTER TABLE users ADD COLUMN created_at FLOAT")
                    )
                if "username" not in columns:
                    connection.execute(
                        text("ALTER TABLE users ADD COLUMN username VARCHAR(24)")
                    )
                if "username_set" not in columns:
                    connection.execute(
                        text("ALTER TABLE users ADD COLUMN username_set BOOLEAN NOT NULL DEFAULT 0")
                    )
                match_columns = {
                    column["name"]
                    for column in inspect(connection).get_columns("matches")
                }
                if "game_type" not in match_columns:
                    connection.execute(
                        text(
                            "ALTER TABLE matches ADD COLUMN game_type "
                            "VARCHAR(24) NOT NULL DEFAULT 'bluff'"
                        )
                    )
                if "game_data_json" not in match_columns:
                    connection.execute(
                        text(
                            "ALTER TABLE matches ADD COLUMN game_data_json "
                            "TEXT NOT NULL DEFAULT '{}'"
                        )
                    )
            from .auth import new_friend_code

            existing_codes = {
                row[0]
                for row in connection.execute(
                    text(
                        "SELECT friend_code FROM users "
                        "WHERE friend_code IS NOT NULL AND friend_code != ''"
                    )
                )
            }
            missing_users = connection.execute(
                text(
                    "SELECT id FROM users "
                    "WHERE friend_code IS NULL OR friend_code = ''"
                )
            ).all()
            for (user_id,) in missing_users:
                code = new_friend_code()
                while code in existing_codes:
                    code = new_friend_code()
                connection.execute(
                    text("UPDATE users SET friend_code = :code WHERE id = :user_id"),
                    {"code": code, "user_id": user_id},
                )
                existing_codes.add(code)
            connection.execute(
                text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_friend_code "
                    "ON users (friend_code)"
                )
            )
            connection.execute(
                text(
                    "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_username "
                    "ON users (username)"
                )
            )
        self.Session = sessionmaker(self.engine)

    def record_metric(self, name):
        with self.Session.begin() as session:
            record_metric_with_session(session, name)

    def analytics_summary(self):
        from .auth import User

        since = (date.today() - timedelta(days=29)).isoformat()
        with self.Session() as session:
            visits = session.scalar(
                select(func.coalesce(func.sum(DailyMetric.count), 0)).where(
                    DailyMetric.name == "visit",
                    DailyMetric.day >= since,
                )
            )
            sign_ins = session.scalar(
                select(func.coalesce(func.sum(DailyMetric.count), 0)).where(
                    DailyMetric.name == "sign_in",
                    DailyMetric.day >= since,
                )
            )
            registered_accounts = session.scalar(
                select(func.count(User.id))
            )
        return {
            "total_visits": visits,
            "total_sign_ins": sign_ins,
            "registered_accounts": registered_accounts,
        }

    def save(self, room):
        if room.history_saved:
            return
        participants = _history_participant_ids(room)
        if not participants:
            room.history_saved = True
            return

        with self.Session.begin() as session:
            match = Match(
                room_code=room.id,
                started_at=datetime.fromtimestamp(room.started_at, tz=timezone.utc),
                finished_at=datetime.now(timezone.utc),
                players_json=json.dumps(
                    [
                        {
                            "id": player.id,
                            "name": player.name,
                            "user_id": _history_user_id(room, player.id),
                        }
                        for player in room.game.players
                    ]
                ),
                standings_json=json.dumps(room.game.finishing_order),
            )
            session.add(match)
            session.flush()
            for user_id in participants:
                session.add(
                    MatchParticipation(match_id=match.id, user_id=user_id)
                )
        room.history_saved = True

    def save_teen_patti(self, room):
        if room.history_saved:
            return
        participants = _history_participant_ids(room)
        if not participants:
            room.history_saved = True
            return
        from .api.teen_patti_manager import TeenPattiManager

        standings = TeenPattiManager.match_standings(room)
        winner_id = standings[0]["id"]
        player_data = [
            {
                "id": player.id,
                "user_id": _history_user_id(room, player.id),
                "name": player.name,
                "coins": player.coins,
                "contributed": next(
                    result["contributed"]
                    for result in standings
                    if result["id"] == player.id
                ),
                "payout": next(
                    result["payout"]
                    for result in standings
                    if result["id"] == player.id
                ),
                "net": next(
                    result["net"]
                    for result in standings
                    if result["id"] == player.id
                ),
                "lost": next(
                    result["lost"]
                    for result in standings
                    if result["id"] == player.id
                ),
                "eliminated": player.eliminated,
            }
            for player in room.players
        ]
        data = {
            "winner_id": winner_id,
            "hands_played": room.hands_played,
            "hands_limit": room.hands_limit,
            "hand_results": room.hand_results,
            "standings": standings,
            "players": player_data,
        }
        with self.Session.begin() as session:
            match = Match(
                room_code=room.id,
                started_at=datetime.fromtimestamp(room.started_at, tz=timezone.utc),
                finished_at=datetime.now(timezone.utc),
                players_json=json.dumps(
                    [
                        {
                            "id": player.id,
                            "name": player.name,
                            "user_id": _history_user_id(room, player.id),
                        }
                        for player in room.players
                    ]
                ),
                standings_json=json.dumps([item["id"] for item in standings]),
                game_type="teen_patti",
                game_data_json=json.dumps(data),
            )
            session.add(match)
            session.flush()
            for user_id in participants:
                session.add(MatchParticipation(match_id=match.id, user_id=user_id))
        room.history_saved = True

    def save_drawing_match(self, room):
        if room.history_saved:
            return
        participants = _history_participant_ids(room)
        if not participants:
            room.history_saved = True
            return
        standings = sorted(
            room.players,
            key=lambda player: (
                player.score,
                player.ratings_total / player.ratings_count
                if player.ratings_count else 0,
            ),
            reverse=True,
        )
        players_data = [
            {
                "id": player.id,
                "user_id": _history_user_id(room, player.id),
                "name": player.name,
                "score": player.score,
                "turns_drawn": player.turns_drawn,
                "average_rating": (
                    round(player.ratings_total / player.ratings_count, 1)
                    if player.ratings_count else None
                ),
            }
            for player in room.players
        ]
        data = {
            "rounds_played": len(room.round_results),
            "players": players_data,
        }
        with self.Session.begin() as session:
            match = Match(
                room_code=room.id,
                started_at=datetime.fromtimestamp(
                    room.started_at or datetime.now(timezone.utc).timestamp(),
                    tz=timezone.utc,
                ),
                finished_at=datetime.now(timezone.utc),
                players_json=json.dumps(
                    [
                        {
                            "id": player.id,
                            "name": player.name,
                            "user_id": _history_user_id(room, player.id),
                        }
                        for player in room.players
                    ]
                ),
                standings_json=json.dumps([player.id for player in standings]),
                game_type="drawing_guess",
                game_data_json=json.dumps(data),
            )
            session.add(match)
            session.flush()
            for user_id in participants:
                session.add(MatchParticipation(match_id=match.id, user_id=user_id))
        room.history_saved = True

    def save_seep_match(self, room):
        if room.history_saved:
            return
        participants = _history_participant_ids(room)
        if not participants:
            room.history_saved = True
            return
        game = room.game
        ordered_players = sorted(
            enumerate(room.players),
            key=lambda item: (
                game.team_scores[game._team(item[0])],
                -item[0],
            ),
            reverse=True,
        )
        players_data = [
            {
                "id": player.id,
                "user_id": _history_user_id(room, player.id),
                "name": player.name,
                "team": game._team(index),
                "score": game.team_scores[game._team(index)],
                "winner": game._team(index) == game.winner_team,
            }
            for index, player in enumerate(room.players)
        ]
        data = {
            "mode": room.mode,
            "baazi_number": game.baazi_number,
            "baazi_outcome": game.baazi_outcome,
            "baazi_history": game.baazi_history,
            "winner_team": game.winner_team,
            "team_scores": game.team_scores,
            "deals_played": game.hand_number - game.baazi_started_hand + 1,
            "deal_history": [
                deal for deal in game.deal_history
                if deal.get("baazi_number", game.baazi_number) == game.baazi_number
            ],
            "players": players_data,
        }
        with self.Session.begin() as session:
            match = Match(
                room_code=room.id,
                started_at=datetime.fromtimestamp(room.started_at, tz=timezone.utc),
                finished_at=datetime.now(timezone.utc),
                players_json=json.dumps(
                    [
                        {"id": player.id, "name": player.name, "user_id": _history_user_id(room, player.id)}
                        for player in room.players
                    ]
                ),
                standings_json=json.dumps([player.id for _, player in ordered_players]),
                game_type="seep",
                game_data_json=json.dumps(data),
            )
            session.add(match)
            session.flush()
            for user_id in participants:
                session.add(MatchParticipation(match_id=match.id, user_id=user_id))
        room.history_saved = True

    def by_user(self, user_id, limit=20):
        with self.Session() as session:
            rows = session.scalars(
                select(Match)
                .join(MatchParticipation, MatchParticipation.match_id == Match.id)
                .where(MatchParticipation.user_id == user_id)
                .order_by(Match.id.desc())
                .limit(limit)
            ).all()
            return [
                {
                    "room_code": row.room_code,
                    "game_type": row.game_type,
                    "started_at": row.started_at,
                    "finished_at": row.finished_at,
                    "players": [
                        {"id": player["id"], "name": player["name"]}
                        for player in json.loads(row.players_json)
                    ],
                    "standings": json.loads(row.standings_json),
                    "game_data": {
                        key: value
                        for key, value in json.loads(
                            row.game_data_json or "{}"
                        ).items()
                        if key != "players"
                    },
                    "my_game_data": next(
                        (
                            {
                                key: value
                                for key, value in player.items()
                                if key != "user_id"
                            }
                            for player in json.loads(
                                row.game_data_json or "{}"
                            ).get("players", [])
                            if player.get("user_id") == user_id
                        ),
                        None,
                    ),
                }
                for row in rows
            ]
