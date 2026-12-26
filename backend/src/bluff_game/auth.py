import hashlib
import json
import secrets
import time
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from uuid import uuid4

from google.auth.exceptions import GoogleAuthError, TransportError
from google.auth.transport.requests import Request as GoogleRequest
from google.oauth2.id_token import verify_oauth2_token
from sqlalchemy import (
    Float,
    func,
    ForeignKey,
    String,
    UniqueConstraint,
    and_,
    delete,
    or_,
    select,
    update,
)
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, mapped_column, sessionmaker

from .bot_identities import level_for_games, title_for_level
from .avatars import FREE_AVATARS, avatar_picture
from .history import Base, DailyMetric, record_metric_with_session

NONCE_TTL_SECONDS = 5 * 60
SESSION_TTL_SECONDS = 30 * 24 * 60 * 60
FRIEND_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"


def _profile_picture(user):
    return avatar_picture(user.avatar_id) or user.picture


def period_days(period: str):
    return {"today": 1, "week": 7, "month": 30, "year": 365}.get(period, 1)


def new_friend_code():
    return "PA" + "".join(
        secrets.choice(FRIEND_CODE_ALPHABET) for _ in range(10)
    )


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    google_sub: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    email: Mapped[str] = mapped_column(String(320))
    username: Mapped[str | None] = mapped_column(String(24), unique=True, nullable=True, index=True)
    username_set: Mapped[bool] = mapped_column(default=False, server_default="0")
    display_name: Mapped[str] = mapped_column(String(120), default="Player")
    picture: Mapped[str | None] = mapped_column(String(2048), nullable=True)
    avatar_id: Mapped[str | None] = mapped_column(String(32), nullable=True)
    status: Mapped[str] = mapped_column(String(80), default="", server_default="")
    city: Mapped[str] = mapped_column(String(80), default="", server_default="")
    friend_code: Mapped[str | None] = mapped_column(
        String(12),
        unique=True,
        nullable=True,
    )
    last_seen_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    banned_at: Mapped[float | None] = mapped_column(Float, nullable=True)
    created_at: Mapped[float | None] = mapped_column(Float, nullable=True)


class FriendRequest(Base):
    __tablename__ = "friend_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    requester_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    recipient_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[float] = mapped_column(Float)
    __table_args__ = (
        UniqueConstraint(
            "requester_id",
            "recipient_id",
            name="uq_friend_request_pair",
        ),
    )


class Friendship(Base):
    __tablename__ = "friendships"

    user_low: Mapped[str] = mapped_column(
        ForeignKey("users.id"),
        primary_key=True,
    )
    user_high: Mapped[str] = mapped_column(
        ForeignKey("users.id"),
        primary_key=True,
    )
    created_at: Mapped[float] = mapped_column(Float)


class GameInvite(Base):
    __tablename__ = "game_invites"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    sender_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    recipient_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    game_type: Mapped[str] = mapped_column(String(24))
    room_code: Mapped[str] = mapped_column(String(12))
    created_at: Mapped[float] = mapped_column(Float)
    status: Mapped[str] = mapped_column(String(16), default="pending")


class LoginNonce(Base):
    __tablename__ = "login_nonces"

    nonce_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    expires_at: Mapped[float] = mapped_column(Float, index=True)


class AppSession(Base):
    __tablename__ = "app_sessions"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    expires_at: Mapped[float] = mapped_column(Float, index=True)
    revoked_at: Mapped[float | None] = mapped_column(Float, nullable=True)


class GuestSession(Base):
    __tablename__ = "guest_sessions"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    # Guest IDs are prefixed UUIDs ("guest_" + 32 hex characters).
    guest_id: Mapped[str] = mapped_column(String(38), index=True)
    display_name: Mapped[str] = mapped_column(String(32))
    expires_at: Mapped[float] = mapped_column(Float, index=True)


class Announcement(Base):
    __tablename__ = "announcements"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    title: Mapped[str] = mapped_column(String(120))
    message: Mapped[str] = mapped_column(String(1000))
    pinned: Mapped[bool] = mapped_column(default=False, server_default="0")
    created_at: Mapped[float] = mapped_column(Float)
    expires_at: Mapped[float | None] = mapped_column(Float, nullable=True)


class DailyActiveUser(Base):
    __tablename__ = "daily_active_users"

    day: Mapped[str] = mapped_column(String(10), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)


class AnnouncementRead(Base):
    __tablename__ = "announcement_reads"

    announcement_id: Mapped[str] = mapped_column(
        ForeignKey("announcements.id"),
        primary_key=True,
    )
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    read_at: Mapped[float] = mapped_column(Float)


class PlayerReport(Base):
    __tablename__ = "player_reports"

    id: Mapped[str] = mapped_column(String(36), primary_key=True)
    reporter_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    target_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    game_type: Mapped[str] = mapped_column(String(24))
    room_code: Mapped[str] = mapped_column(String(12))
    reason: Mapped[str] = mapped_column(String(80))
    details: Mapped[str] = mapped_column(String(300))
    created_at: Mapped[float] = mapped_column(Float)


@dataclass(frozen=True)
class Identity:
    user_id: str
    is_guest: bool = False
    display_name: str | None = None


class AuthenticationError(ValueError):
    pass


def _digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


class AuthService:
    def __init__(self, sessions: sessionmaker, client_id: str | None):
        self.sessions = sessions
        self.client_id = client_id
        self.session_ttl_seconds = SESSION_TTL_SECONDS

    def create_nonce(self):
        nonce = secrets.token_urlsafe(32)
        with self.sessions.begin() as session:
            now = time.time()
            session.execute(
                delete(LoginNonce).where(LoginNonce.expires_at <= now)
            )
            session.execute(
                delete(AppSession).where(
                    (AppSession.expires_at <= now)
                    | (AppSession.revoked_at.is_not(None))
                )
            )
            session.execute(delete(GuestSession).where(GuestSession.expires_at <= now))
            session.add(
                LoginNonce(
                    nonce_hash=_digest(nonce),
                    expires_at=now + NONCE_TTL_SECONDS,
                )
            )
        return nonce

    def create_guest_session(self):
        token = secrets.token_urlsafe(32)
        guest_id = f"guest_{uuid4().hex}"
        display_name = f"Guest {secrets.randbelow(9000) + 1000}"
        now = time.time()
        with self.sessions.begin() as session:
            session.execute(delete(GuestSession).where(GuestSession.expires_at <= now))
            session.add(
                GuestSession(
                    token_hash=_digest(token),
                    guest_id=guest_id,
                    display_name=display_name,
                    expires_at=now + SESSION_TTL_SECONDS,
                )
            )
        return token, Identity(guest_id, is_guest=True, display_name=display_name)

    def login(self, credential: str, nonce: str):
        if not self.client_id:
            raise RuntimeError("Google sign-in is not configured.")
        try:
            claims = verify_oauth2_token(
                credential,
                GoogleRequest(),
                audience=self.client_id,
            )
        except TransportError as error:
            raise RuntimeError("Google credential verification is temporarily unavailable.") from error
        except (ValueError, GoogleAuthError) as error:
            raise AuthenticationError("Google credential is invalid or expired.") from error

        subject = claims.get("sub")
        email = claims.get("email")
        display_name = claims.get("name")
        picture = claims.get("picture")
        if (
            not isinstance(subject, str)
            or not subject
            or not isinstance(email, str)
            or claims.get("email_verified") is not True
            or claims.get("nonce") != nonce
            or (picture is not None and not isinstance(picture, str))
        ):
            raise AuthenticationError("Google credential claims are incomplete or invalid.")

        now = time.time()
        token = secrets.token_urlsafe(48)
        with self.sessions.begin() as session:
            consumed = session.execute(
                delete(LoginNonce).where(
                    LoginNonce.nonce_hash == _digest(nonce),
                    LoginNonce.expires_at > now,
                )
            )
            if consumed.rowcount != 1:
                raise AuthenticationError("Login nonce is expired or has already been used.")

            user = session.scalar(select(User).where(User.google_sub == subject))
            if user is None:
                try:
                    with session.begin_nested():
                        user = User(
                            id=str(uuid4()),
                            google_sub=subject,
                            email=email,
                            display_name=(
                                display_name.strip()[:120]
                                if isinstance(display_name, str) and display_name.strip()
                                else "Player"
                            ),
                            picture=picture,
                            friend_code=self._unused_friend_code(session),
                            created_at=time.time(),
                        )
                        session.add(user)
                        session.flush()
                except IntegrityError:
                    user = session.scalar(
                        select(User).where(User.google_sub == subject)
                    )
                    if user is None:
                        raise
            else:
                user.email = email
                user.picture = picture

            session.add(
                AppSession(
                    token_hash=_digest(token),
                    user_id=user.id,
                    expires_at=now + SESSION_TTL_SECONDS,
                )
            )
            record_metric_with_session(session, "sign_in")
            user_id = user.id

        return token, user_id

    def profile(self, user_id: str):
        with self.sessions() as session:
            user = session.get(User, user_id)
            if user is None:
                return None
            return {
                "username": user.username,
                "username_set": user.username_set,
                "display_name": user.display_name,
                "picture": _profile_picture(user),
                "google_picture": user.picture,
                "avatar_id": user.avatar_id,
                "status": user.status,
                "city": user.city,
            }

    def profile_for_identity(self, identity: Identity):
        if identity.is_guest:
            return {
                "display_name": identity.display_name or "Guest",
                "picture": None,
                "guest": True,
            }
        return self.profile(identity.user_id)

    def email_for_user(self, user_id: str):
        with self.sessions() as session:
            return session.scalar(
                select(User.email).where(User.id == user_id)
            )

    def account_profile(self, user_id: str):
        from .history import Match, MatchParticipation

        with self.sessions() as session:
            user = session.get(User, user_id)
            if user is None:
                return None
            matches = session.scalars(
                select(Match)
                .join(
                    MatchParticipation,
                    MatchParticipation.match_id == Match.id,
                )
                .where(MatchParticipation.user_id == user_id)
            ).all()
            bluff_matches = sum(match.game_type == "bluff" for match in matches)
            teen_patti_matches = sum(
                match.game_type == "teen_patti" for match in matches
            )
            drawing_matches = [
                match for match in matches
                if match.game_type == "drawing_guess"
            ]
            drawing_wins = sum(
                json.loads(match.standings_json)[:1]
                == [
                    player["id"]
                    for player in json.loads(match.players_json)
                    if player.get("user_id") == user_id
                ][:1]
                for match in drawing_matches
            )
            seep_matches = [match for match in matches if match.game_type == "seep"]
            seep_wins = sum(
                json.loads(match.game_data_json or "{}").get("winner_team")
                == next(
                    (
                        player.get("team")
                        for player in json.loads(match.game_data_json or "{}").get("players", [])
                        if player.get("user_id") == user_id
                    ),
                    None,
                )
                for match in seep_matches
            )
            bluff_wins = 0
            for match in matches:
                if match.game_type != "bluff":
                    continue
                own_player = next(
                    (
                        player
                        for player in json.loads(match.players_json)
                        if player.get("user_id") == user_id
                    ),
                    None,
                )
                if own_player is not None and json.loads(
                    match.standings_json
                )[:1] == [own_player["id"]]:
                    bluff_wins += 1
            teen_patti_data = [
                json.loads(match.game_data_json or "{}")
                for match in matches
                if match.game_type == "teen_patti"
            ]
            own_rows = [
                row
                for data in teen_patti_data
                for row in data.get("players", [])
                if row.get("user_id") == user_id
            ]
            teen_patti_wins = sum(
                data.get("winner_id") == row.get("id")
                for data in teen_patti_data
                for row in data.get("players", [])
                if row.get("user_id") == user_id
            )
            return {
                "username": user.username,
                "username_set": user.username_set,
                "display_name": user.display_name,
                "picture": _profile_picture(user),
                "google_picture": user.picture,
                "avatar_id": user.avatar_id,
                "status": user.status,
                "city": user.city,
                "email": user.email,
                "verified_email": True,
                "friend_code": user.friend_code,
                "stats": {
                    "games_played": len(matches),
                    "bluff_games": bluff_matches,
                    "bluff_wins": bluff_wins,
                    "teen_patti_games": teen_patti_matches,
                    "drawing_guess_games": len(drawing_matches),
                    "drawing_guess_wins": drawing_wins,
                    "seep_games": len(seep_matches),
                    "seep_wins": seep_wins,
                    "teen_patti_wins": teen_patti_wins,
                    "teen_patti_won": sum(row.get("payout", 0) for row in own_rows),
                    "teen_patti_net": sum(row.get("net", 0) for row in own_rows),
                    "teen_patti_lost": sum(row.get("lost", 0) for row in own_rows),
                },
            }

    def set_username(self, user_id: str, username: str):
        normalized = "".join(ch for ch in username.strip() if ch.isalnum())
        if not 3 <= len(normalized) <= 24:
            raise ValueError("Username must be 3 to 24 characters.")
        with self.sessions.begin() as session:
            user = session.get(User, user_id)
            if user is None:
                return None
            if user.username_set:
                raise ValueError("Username cannot be changed after setup.")
            existing = session.scalar(
                select(User).where(User.username.ilike(normalized))
            )
            if existing is not None:
                raise ValueError("That username is already taken.")
            user.username = normalized
            user.username_set = True
            user.display_name = normalized
        return self.account_profile(user_id)

    def update_profile(
        self,
        user_id: str,
        display_name: str,
        status: str,
        city: str = "",
        avatar_id: str | None = None,
        update_avatar: bool = False,
    ):
        with self.sessions.begin() as session:
            user = session.get(User, user_id)
            if user is None:
                return None
            user.display_name = display_name.strip()
            user.status = status.strip()
            user.city = city.strip()
            if update_avatar:
                if avatar_id is not None and avatar_id not in FREE_AVATARS:
                    raise ValueError("Unknown avatar.")
                user.avatar_id = avatar_id
        return self.account_profile(user_id)

    @staticmethod
    def _unused_friend_code(session):
        while True:
            code = new_friend_code()
            if session.scalar(select(User.id).where(User.friend_code == code)) is None:
                return code

    @staticmethod
    def _friend_pair(first_id, second_id):
        return tuple(sorted((first_id, second_id)))

    def social_data(self, user_id: str):
        with self.sessions() as session:
            user = session.get(User, user_id)
            if user is None:
                return None
            friendships = session.scalars(
                select(Friendship).where(
                    or_(
                        Friendship.user_low == user_id,
                        Friendship.user_high == user_id,
                    )
                )
            ).all()
            friends = []
            for friendship in friendships:
                friend_id = (
                    friendship.user_high
                    if friendship.user_low == user_id
                    else friendship.user_low
                )
                friend = session.get(User, friend_id)
                if friend is not None:
                    friends.append(
                        {
                            "id": friend.id,
                            "display_name": friend.display_name,
                            "picture": _profile_picture(friend),
                            "friend_code": friend.friend_code,
                            "online": bool(
                                friend.last_seen_at
                                and friend.last_seen_at > time.time() - 60
                            ),
                        }
                    )

            requests = session.scalars(
                select(FriendRequest).where(
                    or_(
                        FriendRequest.requester_id == user_id,
                        FriendRequest.recipient_id == user_id,
                    )
                )
            ).all()
            incoming = []
            outgoing = []
            for request in requests:
                other_id = (
                    request.requester_id
                    if request.recipient_id == user_id
                    else request.recipient_id
                )
                other = session.get(User, other_id)
                if other is None:
                    continue
                result = {
                    "id": request.id,
                    "user_id": other.id,
                    "display_name": other.display_name,
                    "friend_code": other.friend_code,
                    "picture": other.picture,
                    "online": bool(other.last_seen_at and other.last_seen_at > time.time() - 60),
                    "created_at": request.created_at,
                }
                (incoming if request.recipient_id == user_id else outgoing).append(
                    result
                )
            friends.sort(key=lambda item: item["display_name"].casefold())
            incoming_count = len(incoming)
            return {
                "friend_code": user.friend_code,
                "incoming_request_count": incoming_count,
                "friends": friends,
                "incoming_requests": incoming,
                "outgoing_requests": outgoing,
            }

    def friends_leaderboard(self, user_id: str):
        from .history import Match, MatchParticipation

        with self.sessions() as session:
            user = session.get(User, user_id)
            if user is None:
                return None
            friendships = session.scalars(
                select(Friendship).where(
                    or_(
                        Friendship.user_low == user_id,
                        Friendship.user_high == user_id,
                    )
                )
            ).all()
            friend_ids = {
                friendship.user_high
                if friendship.user_low == user_id
                else friendship.user_low
                for friendship in friendships
            }
            user_ids = friend_ids | {user_id}
            users = session.scalars(select(User).where(User.id.in_(user_ids))).all()
            by_id = {item.id: item for item in users}
            games = ("bluff", "teen_patti", "drawing_guess", "seep")
            stats = {
                identity: {
                    "games_played": 0,
                    "wins": 0,
                    "games_by_type": {
                        game: {"games": 0, "wins": 0} for game in games
                    },
                    "teen_patti_net": 0,
                }
                for identity in by_id
            }
            rows = session.execute(
                select(MatchParticipation.user_id, Match)
                .join(Match, Match.id == MatchParticipation.match_id)
                .where(MatchParticipation.user_id.in_(user_ids))
            ).all()
            for participant_id, match in rows:
                player_rows = json.loads(match.players_json)
                standings = json.loads(match.standings_json)
                game_data = json.loads(match.game_data_json or "{}")
                game_type = match.game_type
                result = stats[participant_id]
                result["games_played"] += 1
                if game_type in result["games_by_type"]:
                    result["games_by_type"][game_type]["games"] += 1

                if game_type == "seep":
                    own_player = next(
                        (
                            item
                            for item in game_data.get("players", [])
                            if item.get("user_id") == participant_id
                        ),
                        None,
                    )
                    won = bool(
                        own_player
                        and own_player.get("team") == game_data.get("winner_team")
                    )
                else:
                    own_player = next(
                        (
                            item
                            for item in player_rows
                            if item.get("user_id") == participant_id
                        ),
                        None,
                    )
                    winner_id = (
                        game_data.get("winner_id")
                        if game_type == "teen_patti"
                        else standings[0] if standings else None
                    )
                    won = bool(own_player and own_player.get("id") == winner_id)

                if won:
                    result["wins"] += 1
                    if game_type in result["games_by_type"]:
                        result["games_by_type"][game_type]["wins"] += 1
                if game_type == "teen_patti":
                    own_result = next(
                        (
                            item
                            for item in game_data.get("players", [])
                            if item.get("user_id") == participant_id
                        ),
                        None,
                    )
                    if own_result:
                        result["teen_patti_net"] += own_result.get("net", 0)

            leaderboard = []
            for identity, player_stats in stats.items():
                player = by_id[identity]
                games_played = player_stats["games_played"]
                leaderboard.append(
                    {
                        "user_id": identity,
                        "display_name": player.display_name,
                        "picture": _profile_picture(player),
                        "is_me": identity == user_id,
                        **player_stats,
                        "win_rate": round(
                            player_stats["wins"] * 100 / games_played, 1
                        ) if games_played else 0,
                    }
                )
            leaderboard.sort(key=lambda item: item["display_name"].casefold())
            leaderboard.sort(
                key=lambda item: (
                    item["wins"],
                    item["win_rate"],
                    item["games_played"],
                ),
                reverse=True,
            )
            return {"leaderboard": leaderboard}

    def announcements_for_user(self, user_id: str):
        with self.sessions() as session:
            now = time.time()
            announcements = session.scalars(
                select(Announcement)
                .where(
                    or_(
                        Announcement.expires_at.is_(None),
                        Announcement.expires_at > now,
                    )
                )
                .order_by(Announcement.pinned.desc(), Announcement.created_at.desc())
            ).all()
            unread = 0
            items = []
            for item in announcements:
                read = session.get(AnnouncementRead, (item.id, user_id))
                if read is None:
                    unread += 1
                items.append({
                    "id": item.id,
                    "title": item.title,
                    "message": item.message,
                    "pinned": item.pinned,
                    "created_at": item.created_at,
                    "read": read is not None,
                })
            return {"announcements": items, "unread_count": unread}

    def mark_announcements_read(self, user_id: str):
        now = time.time()
        with self.sessions.begin() as session:
            announcements = session.scalars(select(Announcement)).all()
            for item in announcements:
                if session.get(AnnouncementRead, (item.id, user_id)) is None:
                    session.add(AnnouncementRead(
                        announcement_id=item.id,
                        user_id=user_id,
                        read_at=now,
                    ))
        return {"read": True}

    def create_announcement(self, title: str, message: str, pinned: bool = False, expires_at: float | None = None):
        with self.sessions.begin() as session:
            item = Announcement(
                id=str(uuid4()),
                title=title.strip()[:120],
                message=message.strip()[:1000],
                pinned=pinned,
                created_at=time.time(),
                expires_at=expires_at,
            )
            if not item.title or not item.message:
                raise ValueError("Announcement title and message are required.")
            session.add(item)
            session.flush()
            return {
                "id": item.id,
                "title": item.title,
                "message": item.message,
                "pinned": item.pinned,
                "created_at": item.created_at,
            }

    def admin_logs(self, period: str = "today"):
        now = time.time()
        start = {
            "today": now - 24 * 60 * 60,
            "week": now - 7 * 24 * 60 * 60,
            "month": now - 30 * 24 * 60 * 60,
            "year": now - 365 * 24 * 60 * 60,
        }.get(period, now - 24 * 60 * 60)
        with self.sessions() as session:
            users = session.scalars(
                select(User)
                .where(User.created_at.is_not(None), User.created_at >= start)
                .order_by(User.created_at.desc())
            ).all()
            table = [
                {
                    "id": user.id,
                    "username": user.username or user.display_name,
                    "email": user.email,
                    "registered_at": user.created_at,
                    "last_seen_at": user.last_seen_at,
                    "banned": user.banned_at is not None,
                }
                for user in users
            ]
            by_day = {}
            for item in table:
                day = datetime.fromtimestamp(item["registered_at"], timezone.utc).date().isoformat()
                by_day[day] = by_day.get(day, 0) + 1
            day_start = (date.today() - timedelta(days=period_days(period) - 1)).isoformat()
            dau_rows = session.execute(
                select(DailyActiveUser.day, func.count(DailyActiveUser.user_id))
                .where(DailyActiveUser.day >= day_start)
                .group_by(DailyActiveUser.day)
            ).all()
            dau_by_day = {row.day: row[1] for row in dau_rows}
            dau_today = dau_by_day.get(date.today().isoformat(), 0)
            active_window = session.scalar(
                select(func.count(User.id)).where(User.last_seen_at >= now - 24 * 60 * 60)
            ) or 0
            return {
                "period": period,
                "registered_users": table,
                "registration_counts": by_day,
                "dau_today": dau_today,
                "active_24h": active_window,
                "dau_average": round(
                    sum(dau_by_day.values()) / max(1, len(dau_by_day)),
                    1,
                ) if dau_by_day else 0,
                "dau_by_day": dau_by_day,
                "total_users": session.scalar(select(func.count(User.id))) or 0,
            }

    def public_profile_for_user(self, user_id: str):
        with self.sessions() as session:
            user = session.get(User, user_id)
            if user is None:
                return None
            public = {
                "id": user.id,
                "username": user.username,
                "display_name": user.display_name,
                "picture": _profile_picture(user),
                "avatar_id": user.avatar_id,
                "status": user.status,
                "city": user.city,
            }
            created_at = user.created_at
            session.close()
        full_profile = self.account_profile(user_id)
        if full_profile is not None:
            stats = full_profile["stats"]
            public["stats"] = stats
            wins = sum(stats.get(key, 0) for key in (
                "bluff_wins", "teen_patti_wins", "drawing_guess_wins", "seep_wins",
            ))
            games = stats.get("games_played", 0)
            level = level_for_games(games, wins)
            public["level"] = level
            public["title"] = title_for_level(level)
            public["win_rate"] = round(100 * wins / games) if games else 0
            if created_at:
                public["member_since"] = datetime.fromtimestamp(created_at, timezone.utc).date().isoformat()
        return public

    def send_friend_request_to_user(self, user_id: str, target_user_id: str):
        with self.sessions.begin() as session:
            user = session.get(User, user_id)
            target = session.get(User, target_user_id)
            if user is None or target is None:
                raise KeyError("The player account was not found.")
            if target.id == user_id:
                raise ValueError("You cannot add yourself as a friend.")
            user_low, user_high = self._friend_pair(user_id, target.id)
            if session.get(Friendship, (user_low, user_high)) is not None:
                raise ValueError("You are already friends.")
            existing = session.scalar(
                select(FriendRequest).where(
                    or_(
                        and_(
                            FriendRequest.requester_id == user_id,
                            FriendRequest.recipient_id == target.id,
                        ),
                        and_(
                            FriendRequest.requester_id == target.id,
                            FriendRequest.recipient_id == user_id,
                        ),
                    )
                )
            )
            if existing is not None:
                raise ValueError("A friend request is already pending.")
            request = FriendRequest(
                id=str(uuid4()),
                requester_id=user_id,
                recipient_id=target.id,
                created_at=time.time(),
            )
            session.add(request)
            session.flush()
            return {"request_id": request.id, "display_name": target.display_name}

    def report_player(self, reporter_id: str, target_id: str, game_type: str, room_code: str, reason: str, details: str):
        if reporter_id == target_id:
            raise ValueError("You cannot report yourself.")
        with self.sessions.begin() as session:
            if session.get(User, reporter_id) is None or session.get(User, target_id) is None:
                raise KeyError("The player account was not found.")
            target = session.get(User, target_id)
            if target is None:
                raise KeyError("The player account was not found.")
            from .config import ANALYTICS_ADMIN_EMAIL
            if target.email.casefold() == ANALYTICS_ADMIN_EMAIL:
                return {
                    "report_id": str(uuid4()),
                    "banned": False,
                    "weekly_report_count": 0,
                    "immune": True,
                }
            report = PlayerReport(
                id=str(uuid4()),
                reporter_id=reporter_id,
                target_id=target_id,
                game_type=game_type,
                room_code=room_code,
                reason=reason,
                details=details,
                created_at=time.time(),
            )
            session.add(report)
            session.flush()

            cutoff = time.time() - 7 * 24 * 60 * 60
            recent_reports = session.scalars(
                select(PlayerReport).where(
                    PlayerReport.target_id == target_id,
                    PlayerReport.created_at >= cutoff,
                )
            ).all()
            unique_reporters = {item.reporter_id for item in recent_reports}
            banned = len(unique_reporters) >= 10
            if banned:
                target.banned_at = time.time()
                session.execute(
                    update(AppSession)
                    .where(
                        AppSession.user_id == target_id,
                        AppSession.revoked_at.is_(None),
                    )
                    .values(revoked_at=time.time())
                )
            return {
                "report_id": report.id,
                "banned": banned,
                "weekly_report_count": len(unique_reporters),
            }

    def send_friend_request(self, user_id: str, friend_code: str):
        code = friend_code.strip().upper()
        with self.sessions.begin() as session:
            user = session.get(User, user_id)
            target = session.scalar(
                select(User).where(User.friend_code == code)
            )
            if user is None or target is None:
                raise KeyError("No account was found for that friend code.")
            if target.id == user_id:
                raise ValueError("You cannot add yourself as a friend.")
            user_low, user_high = self._friend_pair(user_id, target.id)
            friendship = session.get(Friendship, (user_low, user_high))
            if friendship is not None:
                raise ValueError("You are already friends.")
            existing = session.scalar(
                select(FriendRequest).where(
                    or_(
                        and_(
                            FriendRequest.requester_id == user_id,
                            FriendRequest.recipient_id == target.id,
                        ),
                        and_(
                            FriendRequest.requester_id == target.id,
                            FriendRequest.recipient_id == user_id,
                        ),
                    )
                )
            )
            if existing is not None:
                if existing.recipient_id == user_id:
                    raise ValueError("This player already sent you a request.")
                raise ValueError("A friend request is already pending.")
            request_id = str(uuid4())
            session.add(
                FriendRequest(
                    id=request_id,
                    requester_id=user_id,
                    recipient_id=target.id,
                    created_at=time.time(),
                )
            )
        return {"request_id": request_id}

    def respond_friend_request(self, user_id: str, request_id: str, accept: bool):
        with self.sessions.begin() as session:
            request = session.get(FriendRequest, request_id)
            if request is None or request.recipient_id != user_id:
                raise KeyError("Friend request not found.")
            if accept:
                user_low, user_high = self._friend_pair(
                    request.requester_id,
                    request.recipient_id,
                )
                if session.get(Friendship, (user_low, user_high)) is None:
                    session.add(
                        Friendship(
                            user_low=user_low,
                            user_high=user_high,
                            created_at=time.time(),
                        )
                    )
            session.delete(request)
        return {"accepted": accept}

    def remove_friend(self, user_id: str, friend_id: str):
        if user_id == friend_id:
            raise ValueError("You cannot remove yourself.")
        user_low, user_high = self._friend_pair(user_id, friend_id)
        with self.sessions.begin() as session:
            friendship = session.get(Friendship, (user_low, user_high))
            if friendship is None:
                raise KeyError("Friend not found.")
            session.delete(friendship)
        return {"removed": True}

    def send_game_invite(
        self,
        sender_id: str,
        recipient_id: str,
        game_type: str,
        room_code: str,
    ):
        if game_type not in {"bluff", "teen_patti", "drawing_guess", "seep"}:
            raise ValueError("Unsupported game type.")
        with self.sessions.begin() as session:
            user_low, user_high = self._friend_pair(sender_id, recipient_id)
            if session.get(Friendship, (user_low, user_high)) is None:
                raise PermissionError("You can only invite an accepted friend.")
            recipient = session.get(User, recipient_id)
            if recipient is None:
                raise KeyError("Friend not found.")
            existing = session.scalar(
                select(GameInvite).where(
                    GameInvite.sender_id == sender_id,
                    GameInvite.recipient_id == recipient_id,
                    GameInvite.game_type == game_type,
                    GameInvite.room_code == room_code.upper(),
                    GameInvite.status == "pending",
                )
            )
            if existing is not None:
                raise ValueError("This friend already has a pending invite to the room.")
            invite_id = str(uuid4())
            session.add(
                GameInvite(
                    id=invite_id,
                    sender_id=sender_id,
                    recipient_id=recipient_id,
                    game_type=game_type,
                    room_code=room_code.upper(),
                    created_at=time.time(),
                    status="pending",
                )
            )
        return {"invite_id": invite_id}

    def game_invites(self, user_id: str):
        with self.sessions() as session:
            rows = session.scalars(
                select(GameInvite)
                .where(
                    or_(
                        GameInvite.recipient_id == user_id,
                        GameInvite.sender_id == user_id,
                    ),
                    GameInvite.status == "pending",
                    GameInvite.created_at >= time.time() - 7 * 24 * 60 * 60,
                )
                .order_by(GameInvite.created_at.desc())
            ).all()
            result = []
            for invite in rows:
                other_id = (
                    invite.sender_id
                    if invite.recipient_id == user_id
                    else invite.recipient_id
                )
                other = session.get(User, other_id)
                result.append(
                    {
                        "id": invite.id,
                        "direction": (
                            "incoming"
                            if invite.recipient_id == user_id
                            else "outgoing"
                        ),
                        "display_name": other.display_name if other else "Player",
                        "game_type": invite.game_type,
                        "room_code": invite.room_code,
                        "created_at": invite.created_at,
                    }
                )
            return result

    def respond_game_invite(self, user_id: str, invite_id: str, accept: bool):
        with self.sessions.begin() as session:
            invite = session.get(GameInvite, invite_id)
            if invite is None or invite.recipient_id != user_id:
                raise KeyError("Game invite not found.")
            if invite.status != "pending":
                raise ValueError("This game invite has already been answered.")
            invite.status = "accepted" if accept else "declined"
            result = {
                "accepted": accept,
                "game_type": invite.game_type,
                "room_code": invite.room_code,
            }
        return result

    def identity_for_token(self, token: str | None):
        if not token:
            return None
        now = time.time()
        with self.sessions.begin() as session:
            user_id = session.scalar(
                select(AppSession.user_id).where(
                    AppSession.token_hash == _digest(token),
                    AppSession.expires_at > now,
                    AppSession.revoked_at.is_(None),
                )
            )
            if user_id is None:
                guest = session.scalar(
                    select(GuestSession).where(
                        GuestSession.token_hash == _digest(token),
                        GuestSession.expires_at > now,
                    )
                )
                if guest is None:
                    return None
                return Identity(
                    guest.guest_id,
                    is_guest=True,
                    display_name=guest.display_name,
                )
            user = session.get(User, user_id)
            if user is None:
                return None
            if user.banned_at is not None:
                return None
            user.last_seen_at = now
            session.flush()
            today = date.today().isoformat()
            if session.get(DailyActiveUser, (today, user_id)) is None:
                session.add(DailyActiveUser(day=today, user_id=user_id))
            return Identity(user_id)

    def revoke(self, token: str | None):
        if not token:
            return
        with self.sessions.begin() as session:
            session.execute(
                update(AppSession)
                .where(
                    AppSession.token_hash == _digest(token),
                    AppSession.revoked_at.is_(None),
                )
                .values(revoked_at=time.time())
            )
            session.execute(
                delete(GuestSession).where(
                    GuestSession.token_hash == _digest(token)
                )
            )
