import asyncio
import json
from datetime import datetime, timezone
from types import SimpleNamespace
import time

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select, update

from bluff_game import auth as auth_module
from bluff_game.auth import AppSession, AuthService, Friendship, User
from bluff_game.api import auth_routes
from bluff_game.history import History, Match, MatchParticipation
from bluff_game.api.auth_routes import router as auth_router
from bluff_game.api.manager import Manager
from bluff_game.api.routes import router as game_router
from bluff_game.api.teen_patti_manager import TeenPattiManager
from bluff_game.api.drawing_manager import DrawingManager
from bluff_game.api.seep_manager import SeepManager
from bluff_game.api.teen_patti_routes import router as teen_patti_router
from bluff_game.api.drawing_routes import router as drawing_router
from bluff_game.api.seep_routes import router as seep_router
from bluff_game.api.social_routes import router as social_router
from bluff_game.api.analytics_routes import router as analytics_router
from bluff_game.config import TURN_SECONDS
from bluff_game.game import BluffGame
from bluff_game.player import Player
from bluff_game.storage.room_store import MemoryRoomStore
from bluff_game.teen_patti import TeenPattiGame, TeenPattiPlayer, hand_strength
from bluff_game.drawing_words import PROMPTS, PROMPT_HINTS

ORIGIN = "http://localhost:5173"
CAPACITOR_ORIGIN = "https://localhost"


def build_client(path, monkeypatch):
    history = History(f"sqlite:///{path.as_posix()}")
    app = FastAPI()
    app.state.history = history
    app.state.auth = AuthService(history.Session, "google-client-id")
    store = MemoryRoomStore()
    app.state.manager = Manager(store, history)
    app.state.teen_patti_manager = TeenPattiManager(store, history)
    app.state.drawing_manager = DrawingManager(store, history)
    app.state.seep_manager = SeepManager(store, history)
    app.include_router(game_router)
    app.include_router(teen_patti_router)
    app.include_router(drawing_router)
    app.include_router(seep_router)
    app.include_router(social_router)
    app.include_router(analytics_router)
    app.include_router(auth_router)

    def verify(credential, request, audience):
        assert audience == "google-client-id"
        return json.loads(credential)

    monkeypatch.setattr(auth_module, "verify_oauth2_token", verify)
    return TestClient(app), history


def sign_in(client, subject, email):
    nonce = client.get("/auth/nonce").json()["nonce"]
    credential = json.dumps(
        {
            "sub": subject,
            "email": email,
            "email_verified": True,
            "nonce": nonce,
        }
    )
    response = client.post(
        "/auth/google",
        json={"credential": credential, "nonce": nonce},
        headers={"Origin": ORIGIN},
    )
    assert response.status_code == 200
    assert response.json() == {"authenticated": True}
    return nonce, credential


def test_google_nonce_is_single_use(monkeypatch, tmp_path):
    client, _ = build_client(tmp_path / "auth.sqlite", monkeypatch)
    nonce, credential = sign_in(client, "subject-a", "a@example.test")
    replay = client.post(
        "/auth/google",
        json={"credential": credential, "nonce": nonce},
        headers={"Origin": ORIGIN},
    )

    assert replay.status_code == 401
    assert "already been used" in replay.json()["detail"]
    profile = client.get("/auth/me")
    assert profile.status_code == 200
    assert profile.json()["display_name"] == "Player"
    assert "email" not in profile.json()
    assert "google_sub" not in profile.json()


def test_guest_sessions_can_play_without_persisting_match_stats(monkeypatch, tmp_path):
    client, history = build_client(tmp_path / "guest.sqlite", monkeypatch)
    started = client.post("/auth/guest", headers={"Origin": ORIGIN})

    assert started.status_code == 200
    assert started.json()["guest"] is True
    guest_profile = client.get("/auth/me").json()
    assert guest_profile["display_name"] == started.json()["display_name"]
    assert guest_profile["guest"] is True

    created = client.post(
        "/games",
        json={"player_name": guest_profile["display_name"]},
        headers={"Origin": ORIGIN},
    )
    assert created.status_code == 200
    room = client.app.state.manager.store.data[created.json()["game_id"]]
    history.save(room)
    assert room.history_saved is True
    with history.Session() as session:
        assert session.scalars(select(Match)).all() == []

    assert client.get("/auth/me/matches").status_code == 403
    assert client.get("/auth/me/profile").status_code == 403
    assert client.get("/social/me").status_code == 403


def test_friends_leaderboard_aggregates_account_match_results(monkeypatch, tmp_path):
    client, history = build_client(tmp_path / "leaderboard.sqlite", monkeypatch)
    sign_in(client, "leader-one", "one@example.test")
    sign_in(client, "leader-two", "two@example.test")

    with history.Session.begin() as session:
        first = session.scalar(select(User).where(User.email == "one@example.test"))
        second = session.scalar(select(User).where(User.email == "two@example.test"))
        first.display_name = "First Player"
        second.display_name = "Second Player"
        low_id, high_id = sorted((first.id, second.id))
        session.add(Friendship(user_low=low_id, user_high=high_id, created_at=time.time()))
        match = Match(
            room_code="LEADER",
            started_at=datetime.now(timezone.utc),
            finished_at=datetime.now(timezone.utc),
            players_json=json.dumps(
                [
                    {"id": "p1", "name": "First Player", "user_id": first.id},
                    {"id": "p2", "name": "Second Player", "user_id": second.id},
                ]
            ),
            standings_json=json.dumps(["p1", "p2"]),
            game_type="bluff",
            game_data_json="{}",
        )
        session.add(match)
        session.flush()
        session.add_all(
            [
                MatchParticipation(match_id=match.id, user_id=first.id),
                MatchParticipation(match_id=match.id, user_id=second.id),
            ]
        )

    result = client.get("/social/leaderboard")

    assert result.status_code == 200
    leaderboard = result.json()["leaderboard"]
    assert [player["display_name"] for player in leaderboard] == [
        "First Player",
        "Second Player",
    ]
    assert leaderboard[0]["games_by_type"]["bluff"] == {"games": 1, "wins": 1}
    assert leaderboard[1]["games_by_type"]["bluff"] == {"games": 1, "wins": 0}
    assert leaderboard[1]["is_me"] is True


def test_free_avatar_selection_and_google_photo_fallback(monkeypatch, tmp_path):
    client, _ = build_client(tmp_path / "avatar.sqlite", monkeypatch)
    sign_in(client, "avatar-player", "avatar@example.test")

    selected = client.patch(
        "/auth/me/profile",
        json={"display_name": "Avatar Player", "avatar_id": "fox", "city": "Pune"},
        headers={"Origin": ORIGIN},
    )
    assert selected.status_code == 200
    assert selected.json()["avatar_id"] == "fox"
    assert selected.json()["city"] == "Pune"
    assert selected.json()["picture"].startswith("data:image/svg+xml;base64,")

    invalid = client.patch(
        "/auth/me/profile",
        json={"display_name": "Avatar Player", "avatar_id": "paid-gem"},
        headers={"Origin": ORIGIN},
    )
    assert invalid.status_code == 422

    cleared = client.patch(
        "/auth/me/profile",
        json={"display_name": "Avatar Player", "avatar_id": None},
        headers={"Origin": ORIGIN},
    )
    assert cleared.status_code == 200
    assert cleared.json()["avatar_id"] is None
    assert cleared.json()["city"] == ""
    assert cleared.json()["picture"] == cleared.json()["google_picture"]


def test_capacitor_origin_can_sign_in(monkeypatch, tmp_path):
    client, _ = build_client(tmp_path / "capacitor-auth.sqlite", monkeypatch)
    nonce = client.get("/auth/nonce").json()["nonce"]
    credential = json.dumps(
        {
            "sub": "capacitor-subject",
            "email": "capacitor@example.test",
            "email_verified": True,
            "nonce": nonce,
        }
    )

    response = client.post(
        "/auth/google",
        json={"credential": credential, "nonce": nonce},
        headers={"Origin": CAPACITOR_ORIGIN},
    )

    assert response.status_code == 200


def test_production_google_credential_requires_https(monkeypatch, tmp_path):
    client, _ = build_client(tmp_path / "https.sqlite", monkeypatch)
    monkeypatch.setattr(auth_routes, "APP_ENV", "production")
    nonce = client.get("/auth/nonce").json()["nonce"]
    credential = json.dumps(
        {
            "sub": "subject-https",
            "email": "https@example.test",
            "email_verified": True,
            "nonce": nonce,
        }
    )
    body = {"credential": credential, "nonce": nonce}
    headers = {"Origin": ORIGIN}

    rejected = client.post("/auth/google", json=body, headers=headers)
    assert rejected.status_code == 400

    https_client = TestClient(client.app, base_url="https://testserver")
    accepted = https_client.post("/auth/google", json=body, headers=headers)
    assert accepted.status_code == 200
    assert "secure" in accepted.headers["set-cookie"].lower()
    assert "samesite=none" in accepted.headers["set-cookie"].lower()


def test_host_can_create_room_with_one_to_three_decks(
    monkeypatch, tmp_path
):
    client, _ = build_client(tmp_path / "decks.sqlite", monkeypatch)
    guest = TestClient(client.app)
    sign_in(client, "deck-host", "host@example.test")
    sign_in(guest, "deck-guest", "guest@example.test")

    for deck_count in (1, 2, 3):
        body = {"player_name": "Host"}
        if deck_count != 1:
            body["deck_count"] = deck_count
        created = client.post("/games", json=body, headers={"Origin": ORIGIN})
        assert created.status_code == 200
        game_id = created.json()["game_id"]
        room = client.get(f"/games/{game_id}").json()
        assert room["deck_count"] == deck_count

        joined = guest.post(
            f"/games/{game_id}/join",
            json={"player_name": f"Guest {deck_count}"},
            headers={"Origin": ORIGIN},
        )
        assert joined.status_code == 200
        started = client.post(f"/games/{game_id}/start", headers={"Origin": ORIGIN})
        assert started.status_code == 200
        assert len(client.get(f"/games/{game_id}/state").json()["your_hand"]) == (
            52 * deck_count // 2
        )
        assert len(guest.get(f"/games/{game_id}/state").json()["your_hand"]) == (
            52 * deck_count // 2
        )

    for deck_count in (0, 4):
        rejected = client.post(
            "/games",
            json={"player_name": "Host", "deck_count": deck_count},
            headers={"Origin": ORIGIN},
        )
        assert rejected.status_code == 422


def test_expired_app_session_is_rejected(monkeypatch, tmp_path):
    client, history = build_client(tmp_path / "expired.sqlite", monkeypatch)
    sign_in(client, "subject-expired", "expired@example.test")
    token = client.cookies.get("bluff_session")
    with history.Session.begin() as session:
        session.execute(
            update(AppSession)
            .where(AppSession.token_hash == auth_module._digest(token))
            .values(expires_at=0)
        )

    assert client.get("/auth/me").status_code == 401


def test_two_accounts_cannot_select_another_seat_or_read_its_hand(
    monkeypatch, tmp_path
):
    owner, history = build_client(tmp_path / "accounts.sqlite", monkeypatch)
    guest = TestClient(owner.app)
    stranger = TestClient(owner.app)
    sign_in(owner, "subject-owner", "owner@example.test")
    sign_in(guest, "subject-guest", "guest@example.test")
    sign_in(stranger, "subject-stranger", "stranger@example.test")

    with owner.app.state.history.Session.begin() as db:
        owner_account = db.scalar(
            select(User).where(User.google_sub == "subject-owner")
        )
        owner_account.picture = "https://images.example.test/owner.png"

    room = owner.post(
        "/games",
        json={"player_name": "Owner"},
        headers={"Origin": ORIGIN},
    ).json()
    joined = guest.post(
        f"/games/{room['game_id']}/join",
        json={"player_name": "Guest"},
        headers={"Origin": ORIGIN},
    ).json()

    owner_room = owner.get(f"/games/{room['game_id']}")
    assert owner_room.status_code == 200
    assert owner_room.json()["is_host"] is True
    owner_seat = next(
        player for player in owner_room.json()["players"]
        if player["id"] == room["player_id"]
    )
    assert owner_seat["picture"] == "https://images.example.test/owner.png"
    assert owner_seat["presence"] == "online"
    assert guest.get(f"/games/{room['game_id']}").json()["is_host"] is False
    stored_room = owner.app.state.manager.store.data[room["game_id"]]
    stored_room.turn_deadline = time.time() - 1
    assert stranger.get(f"/games/{room['game_id']}").status_code == 403
    assert not stored_room.paused
    stored_room.turn_deadline = time.time() + 40
    assert guest.post(
        f"/games/{room['game_id']}/start",
        headers={"Origin": ORIGIN},
    ).status_code == 403
    started = owner.post(
        f"/games/{room['game_id']}/start",
        headers={"Origin": ORIGIN},
    )
    assert started.status_code == 200
    assert "your_hand" not in started.json()
    original_deadline = stored_room.turn_deadline
    original_hand = owner.get(f"/games/{room['game_id']}/state").json()["your_hand"]
    repeated = owner.post(
        f"/games/{room['game_id']}/start",
        headers={"Origin": ORIGIN},
    )
    assert repeated.status_code == 200
    assert stored_room.turn_deadline == original_deadline
    assert owner.get(f"/games/{room['game_id']}/state").json()["your_hand"] == original_hand
    assert owner.post(
        f"/games/{room['game_id']}/emote",
        json={"emote": "clap"},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    assert guest.post(
        f"/games/{room['game_id']}/emote",
        json={"emote": "wow"},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    outsider_emote = stranger.post(
        f"/games/{room['game_id']}/emote",
        json={"emote": "heart"},
        headers={"Origin": ORIGIN},
    )
    assert outsider_emote.status_code == 403
    emotes = owner.get(f"/games/{room['game_id']}").json()["recent_emotes"]
    assert {event["emote"] for event in emotes} == {"clap", "wow"}
    dialogue = owner.post(
        f"/games/{room['game_id']}/dialogue",
        json={"dialogue": "arre_bhai"},
        headers={"Origin": ORIGIN},
    )
    assert dialogue.status_code == 200
    assert owner.get(f"/games/{room['game_id']}").json()["recent_emotes"][0][
        "dialogue"
    ] == "arre_bhai"
    custom_text = owner.post(
        f"/games/{room['game_id']}/dialogue",
        json={"custom_text": "The crown is still up for grabs."},
        headers={"Origin": ORIGIN},
    )
    assert custom_text.status_code == 200
    assert owner.get(f"/games/{room['game_id']}").json()["recent_emotes"][0][
        "custom_text"
    ] == "The crown is still up for grabs."
    blank_custom_text = owner.post(
        f"/games/{room['game_id']}/dialogue",
        json={"custom_text": "   "},
        headers={"Origin": ORIGIN},
    )
    assert blank_custom_text.status_code == 422
    oversized_custom_text = owner.post(
        f"/games/{room['game_id']}/dialogue",
        json={"custom_text": "x" * 121},
        headers={"Origin": ORIGIN},
    )
    assert oversized_custom_text.status_code == 422
    invalid_dialogue = owner.post(
        f"/games/{room['game_id']}/dialogue",
        json={"dialogue": "a custom message"},
        headers={"Origin": ORIGIN},
    )
    assert invalid_dialogue.status_code == 422
    invalid_both = owner.post(
        f"/games/{room['game_id']}/dialogue",
        json={"dialogue": "arre_bhai", "custom_text": "also this"},
        headers={"Origin": ORIGIN},
    )
    assert invalid_both.status_code == 422

    owner_state = owner.get(f"/games/{room['game_id']}/state").json()
    guest_state = guest.get(f"/games/{room['game_id']}/state").json()
    assert owner_state["your_hand"] != guest_state["your_hand"]
    assert owner_state["players"][0]["id"] == room["player_id"]
    assert guest_state["players"][1]["id"] == joined["player_id"]
    assert owner.get(
        f"/games/{room['game_id']}/players/{joined['player_id']}"
    ).status_code == 404

    paused = owner.post(
        f"/games/{room['game_id']}/pause",
        json={},
        headers={"Origin": ORIGIN},
    )
    assert paused.status_code == 200
    paused_room = guest.get(f"/games/{room['game_id']}").json()
    assert paused_room["paused"] is True
    assert next(
        player for player in paused_room["players"]
        if player["id"] == room["player_id"]
    )["on_hold"] is True
    assert owner.post(
        f"/games/{room['game_id']}/resume",
        json={},
        headers={"Origin": ORIGIN},
    ).status_code == 200

    other_player_id = (
        guest_state["current_player_id"]
        if owner_state["current_player_id"] == room["player_id"]
        else room["player_id"]
    )
    attacker = guest if owner_state["current_player_id"] == room["player_id"] else owner
    forged = attacker.post(
        f"/games/{room['game_id']}/play",
        json={
            "player_id": other_player_id,
            "card_indices": [0],
            "claimed_rank": "A",
        },
        headers={"Origin": ORIGIN},
    )
    assert forged.status_code == 422
    denied = attacker.post(
        f"/games/{room['game_id']}/play",
        json={"card_indices": [0], "claimed_rank": "A"},
        headers={"Origin": ORIGIN},
    )
    assert denied.status_code == 409

    with history.Session.begin() as session:
        owner_user = session.scalar(select(User).where(User.google_sub == "subject-owner"))
        guest_user = session.scalar(select(User).where(User.google_sub == "subject-guest"))
        assert owner_user is not None
        assert guest_user is not None
        owner_user_id = owner_user.id
        guest_user_id = guest_user.id

    history.save(
        SimpleNamespace(
            id="MATCH",
            started_at=time.time(),
            history_saved=False,
            game=SimpleNamespace(
                players=[
                    Player(room["player_id"], "Owner"),
                    Player(joined["player_id"], "Guest"),
                ],
                finishing_order=[room["player_id"], joined["player_id"]],
            ),
            seat_users={
                room["player_id"]: owner_user_id,
                joined["player_id"]: guest_user_id,
            },
        )
    )

    with history.Session.begin() as session:
        session.add(
            Match(
                room_code="LEGACY",
                started_at=datetime.now(timezone.utc),
                finished_at=datetime.now(timezone.utc),
                players_json=json.dumps(
                    [
                        {"id": room["player_id"], "name": "Owner"},
                        {"id": joined["player_id"], "name": "Guest"},
                    ]
                ),
                standings_json=json.dumps(
                    [room["player_id"], joined["player_id"]]
                ),
            )
        )

    assert len(owner.get("/auth/me/matches").json()) == 1
    assert len(guest.get("/auth/me/matches").json()) == 1
    assert stranger.get("/auth/me/matches").json() == []
    assert "owner@example.test" not in str(owner.get(f"/games/{room['game_id']}").json())
    assert "subject-owner" not in str(owner.get(f"/games/{room['game_id']}").json())

    left = owner.post(
        f"/games/{room['game_id']}/leave",
        json={},
        headers={"Origin": ORIGIN},
    )
    assert left.status_code == 200
    guest_room_after_leave = guest.get(f"/games/{room['game_id']}").json()
    owner_seat_after_leave = next(
        player for player in guest_room_after_leave["players"]
        if player["id"] == room["player_id"]
    )
    assert owner_seat_after_leave["presence"] == "left"
    guest_events = guest_room_after_leave["recent_emotes"]
    assert any(
        event["kind"] == "system"
        and event["system_event"] == "leave"
        and event["player_id"] == room["player_id"]
        for event in guest_events
    )

    assert owner.post("/auth/logout", headers={"Origin": ORIGIN}).status_code == 200
    assert owner.get("/auth/me").status_code == 401


def test_concurrent_host_start_deals_once(monkeypatch, tmp_path):
    owner, _ = build_client(tmp_path / "concurrent-start.sqlite", monkeypatch)
    guest = TestClient(owner.app)
    sign_in(owner, "subject-host", "host@example.test")
    sign_in(guest, "subject-guest-start", "guest-start@example.test")
    created = owner.post(
        "/games",
        json={"player_name": "Host"},
        headers={"Origin": ORIGIN},
    ).json()
    guest.post(
        f"/games/{created['game_id']}/join",
        json={"player_name": "Guest"},
        headers={"Origin": ORIGIN},
    )

    with owner.app.state.history.Session() as db:
        host_user = db.scalar(select(User).where(User.google_sub == "subject-host"))
        host_user_id = host_user.id

    async def concurrent_start():
        manager = owner.app.state.manager
        return await asyncio.gather(
            manager.start(created["game_id"], host_user_id),
            manager.start(created["game_id"], host_user_id),
        )

    first, second = asyncio.run(concurrent_start())
    assert first.game is second.game
    assert first.turn_deadline == second.turn_deadline
    assert first.game.status.value == "playing"


def test_spectator_can_watch_waiting_and_started_room_without_a_hand(
    monkeypatch, tmp_path
):
    host, _ = build_client(tmp_path / "spectators.sqlite", monkeypatch)
    guest = TestClient(host.app)
    spectator = TestClient(host.app)
    sign_in(host, "spectator-host", "host@example.test")
    sign_in(guest, "spectator-player", "player@example.test")
    sign_in(spectator, "spectator-viewer", "viewer@example.test")

    created = host.post(
        "/games",
        json={"player_name": "Host"},
        headers={"Origin": ORIGIN},
    ).json()
    game_id = created["game_id"]
    guest.post(
        f"/games/{game_id}/join",
        json={"player_name": "Player"},
        headers={"Origin": ORIGIN},
    )

    joined = spectator.post(
        f"/games/{game_id}/spectate",
        json={},
        headers={"Origin": ORIGIN},
    )
    assert joined.status_code == 200
    assert joined.json()["status"] == "waiting"
    lobby = spectator.get(f"/games/{game_id}")
    assert lobby.status_code == 200
    assert lobby.json()["is_spectator"] is True
    assert lobby.json()["spectators"] == ["Player"]
    cannot_take_player_seat = spectator.post(
        f"/games/{game_id}/join",
        json={"player_name": "Viewer"},
        headers={"Origin": ORIGIN},
    )
    assert cannot_take_player_seat.status_code == 409
    assert spectator.get(f"/games/{game_id}/state").status_code == 409

    assert host.post(
        f"/games/{game_id}/start",
        headers={"Origin": ORIGIN},
    ).status_code == 200
    public_state = spectator.get(f"/games/{game_id}/state")
    assert public_state.status_code == 200
    assert "your_hand" not in public_state.json()
    assert public_state.json()["available_actions"] == []
    assert public_state.json()["spectating"] is True
    assert spectator.post(
        f"/games/{game_id}/emote",
        json={"emote": "clap"},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    assert spectator.post(
        f"/games/{game_id}/dialogue",
        json={"custom_text": "Watching the table"},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    spectator_messages = host.get(f"/games/{game_id}").json()["recent_emotes"]
    assert any(
        item.get("player_name") == "Player"
        and item.get("custom_text") == "Watching the table"
        for item in spectator_messages
    )

    assert spectator.post(
        f"/games/{game_id}/spectate/leave",
        json={},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    assert spectator.get(f"/games/{game_id}").status_code == 403


def test_host_can_kick_before_and_during_game_only(monkeypatch, tmp_path):
    host, history = build_client(tmp_path / "kicks.sqlite", monkeypatch)
    guest = TestClient(host.app)
    third = TestClient(host.app)
    sign_in(host, "kick-host", "host@example.test")
    sign_in(guest, "kick-guest", "guest@example.test")
    sign_in(third, "kick-third", "third@example.test")

    created = host.post(
        "/games",
        json={"player_name": "Host"},
        headers={"Origin": ORIGIN},
    ).json()
    game_id = created["game_id"]
    guest.post(
        f"/games/{game_id}/join",
        json={"player_name": "Guest"},
        headers={"Origin": ORIGIN},
    )
    host_room = host.get(f"/games/{game_id}").json()
    guest_id = next(
        player["id"] for player in host_room["players"]
        if player["name"] == "Guest"
    )

    denied = guest.post(
        f"/games/{game_id}/players/{created['player_id']}/kick",
        json={},
        headers={"Origin": ORIGIN},
    )
    assert denied.status_code == 403
    removed = host.post(
        f"/games/{game_id}/players/{guest_id}/kick",
        json={},
        headers={"Origin": ORIGIN},
    )
    assert removed.status_code == 200
    assert all(
        player["id"] != guest_id
        for player in host.get(f"/games/{game_id}").json()["players"]
    )

    rejoined = guest.post(
        f"/games/{game_id}/join",
        json={"player_name": "Guest"},
        headers={"Origin": ORIGIN},
    ).json()
    third_joined = third.post(
        f"/games/{game_id}/join",
        json={"player_name": "Third"},
        headers={"Origin": ORIGIN},
    ).json()
    assert host.post(
        f"/games/{game_id}/start",
        headers={"Origin": ORIGIN},
    ).status_code == 200

    target_id = rejoined["player_id"]
    kicked = host.post(
        f"/games/{game_id}/players/{target_id}/kick",
        json={},
        headers={"Origin": ORIGIN},
    )
    assert kicked.status_code == 200
    after_state = host.get(f"/games/{game_id}/state").json()
    assert after_state["status"] == "playing"
    assert after_state["current_player_id"] != target_id
    target = next(player for player in after_state["players"] if player["id"] == target_id)
    assert target["forfeited"] is True
    assert guest.get(f"/games/{game_id}").status_code == 403
    assert host.app.state.manager.store.data[game_id].game.event_log[-1]["type"] == "forfeit"

    finished = host.post(
        f"/games/{game_id}/players/{third_joined['player_id']}/kick",
        json={},
        headers={"Origin": ORIGIN},
    )
    assert finished.status_code == 200
    assert finished.json()["status"] == "finished"
    assert host.app.state.manager.store.data[game_id].history_saved is True
    assert len(history.by_user(host.app.state.manager.store.data[game_id].seat_users[
        created["player_id"]
    ])) == 1


def test_eight_player_deal_and_25_second_turn_default():
    players = [Player(str(index), f"Player {index}") for index in range(8)]
    game = BluffGame(players)
    game.start(seed=23)

    assert game.status.value == "playing"
    assert len(game.players) == 8
    assert sum(player.card_count for player in game.players) == 52
    assert max(player.card_count for player in game.players) == 7
    assert TURN_SECONDS == 25


def test_teen_patti_hand_ranking_uses_standard_categories():
    from bluff_game.card import Card, Rank, Suit
    from bluff_game.teen_patti import describe_hand

    trail = (
        Card(Rank.QUEEN, Suit.CLUBS),
        Card(Rank.QUEEN, Suit.HEARTS),
        Card(Rank.QUEEN, Suit.SPADES),
    )
    pure_sequence = (
        Card(Rank.ACE, Suit.CLUBS),
        Card(Rank.KING, Suit.CLUBS),
        Card(Rank.QUEEN, Suit.CLUBS),
    )
    sequence = (
        Card(Rank.ACE, Suit.CLUBS),
        Card(Rank.KING, Suit.HEARTS),
        Card(Rank.QUEEN, Suit.SPADES),
    )
    color = (
        Card(Rank.ACE, Suit.CLUBS),
        Card(Rank.NINE, Suit.CLUBS),
        Card(Rank.FOUR, Suit.CLUBS),
    )
    pair = (
        Card(Rank.SEVEN, Suit.CLUBS),
        Card(Rank.SEVEN, Suit.HEARTS),
        Card(Rank.FOUR, Suit.SPADES),
    )
    high_card = (
        Card(Rank.ACE, Suit.CLUBS),
        Card(Rank.NINE, Suit.HEARTS),
        Card(Rank.FOUR, Suit.SPADES),
    )
    ace_low_sequence = (
        Card(Rank.ACE, Suit.CLUBS),
        Card(Rank.THREE, Suit.HEARTS),
        Card(Rank.TWO, Suit.SPADES),
    )

    assert hand_strength(trail) > hand_strength(pure_sequence)
    assert hand_strength(pure_sequence) > hand_strength(sequence)
    assert hand_strength(sequence) > hand_strength(color)
    assert hand_strength(color) > hand_strength(pair)
    assert hand_strength(pair) > hand_strength(high_card)
    assert describe_hand(ace_low_sequence) == "Sequence: Three-high sequence"


def test_teen_patti_boot_random_starter_and_clockwise_blind_call():
    import random

    players = [
        TeenPattiPlayer("first", "First"),
        TeenPattiPlayer("second", "Second"),
        TeenPattiPlayer("third", "Third"),
    ]
    seed = 37
    expected_rng = random.Random(seed)
    expected_rng.shuffle([None] * 52)
    expected_starter_index = expected_rng.randrange(len(players))
    game = TeenPattiGame(players)
    game.start(seed=seed)

    assert [player.coins for player in players] == [99, 99, 99]
    assert game.pot == 3
    assert game.current_stake == 2
    assert game.current_player_index == expected_starter_index
    starter_index = game.current_player_index
    starter = game.current_player

    game.act(starter.id, "chaal")

    assert starter.blind_plays == 1
    assert starter.contributed == 2
    assert game.pot == 4
    assert game.current_player_index == (starter_index + 1) % len(players)


def test_teen_patti_players_can_reveal_cards_before_their_turn():
    players = [
        TeenPattiPlayer("first", "First"),
        TeenPattiPlayer("second", "Second"),
        TeenPattiPlayer("third", "Third"),
    ]
    game = TeenPattiGame(players)
    game.start(seed=13)
    viewer = next(player for player in players if player.id != game.current_player.id)
    other = next(
        player for player in players
        if player.id not in {viewer.id, game.current_player.id}
    )

    assert "see" in game.public_state(viewer.id)["available_actions"]
    game.act(viewer.id, "see")

    assert game.public_state(viewer.id)["your_hand"]
    assert game.public_state(other.id)["your_hand"] is None
    assert all(player["cards"] is None for player in game.public_state(other.id)["players"])


def test_teen_patti_blind_limit_and_explicit_double():
    players = [
        TeenPattiPlayer("first", "First"),
        TeenPattiPlayer("second", "Second"),
    ]
    game = TeenPattiGame(players)
    game.start(seed=9)
    game.current_player_index = 0

    game.act("first", "chaal")
    game.act("second", "chaal")
    game.act("first", "chaal")
    game.act("second", "chaal")
    with pytest.raises(ValueError, match="See your cards"):
        game.act("first", "chaal")

    game.act("first", "see")
    game.act("first", "double")

    assert players[0].blind_plays == 2
    assert players[0].seen is True
    assert game.current_stake == 4
    assert players[0].contributed == 7


def test_teen_patti_show_declines_are_limited_and_side_show_is_private():
    players = [
        TeenPattiPlayer("first", "First"),
        TeenPattiPlayer("second", "Second"),
        TeenPattiPlayer("third", "Third"),
    ]
    game = TeenPattiGame(players)
    game.start(seed=17)
    game.current_player_index = 0

    for requester, target in (
        ("first", "second"),
        ("second", "third"),
        ("third", "first"),
        ("first", "second"),
        ("second", "third"),
        ("third", "first"),
    ):
        balances_before = {player.id: player.coins for player in players}
        pot_before = game.pot
        game.act(requester, "show")
        assert {player.id: player.coins for player in players} == balances_before
        assert game.pot == pot_before
        target_state = game.public_state(target)
        assert target_state["pending_show"]["role"] == "target"
        assert "decline_show" in target_state["available_actions"]
        game.act(target, "decline_show")
        assert {player.id: player.coins for player in players} == balances_before
        assert game.pot == pot_before
        assert game.current_player.id == target

    assert [player.show_declines for player in players] == [2, 2, 2]
    assert game.current_player.id == "first"

    game.act("first", "show")
    assert "decline_show" not in game.public_state("second")["available_actions"]
    game.act("second", "accept_show")

    assert game.last_show["kind"] == "side"
    assert game.public_state("first")["show_result"]["players"]
    assert game.public_state("second")["show_result"]["players"]
    assert game.public_state("third")["show_result"] is None
    assert sum(player.folded for player in players) == 1


def test_teen_patti_showdown_awards_pot_and_reveals_hands():
    from bluff_game.card import Card, Rank, Suit

    players = [
        TeenPattiPlayer("first", "First"),
        TeenPattiPlayer("second", "Second"),
    ]
    game = TeenPattiGame(players)
    game.start(seed=9)
    players[0].cards = (
        Card(Rank.QUEEN, Suit.CLUBS),
        Card(Rank.QUEEN, Suit.HEARTS),
        Card(Rank.QUEEN, Suit.SPADES),
    )
    players[1].cards = (
        Card(Rank.ACE, Suit.CLUBS),
        Card(Rank.KING, Suit.CLUBS),
        Card(Rank.QUEEN, Suit.CLUBS),
    )

    game.act(game.current_player.id, "show")

    assert game.status == "finished"
    assert game.winner_id == "first"
    assert game.pot == 4
    assert players[0].coins == 102
    assert players[0].payout == 4
    assert game.public_state("second")["your_hand"] == ["AC", "KC", "QC"]
    assert game.public_state("second")["players"][0]["cards"] == ["QC", "QH", "QS"]
    assert game.public_state("first")["show_result"]["reason"]
    assert game.public_state("second")["show_result"]["kind"] == "final"


def test_teen_patti_keeps_final_show_available_when_three_player_hand_is_heads_up():
    players = [
        TeenPattiPlayer("first", "First"),
        TeenPattiPlayer("second", "Second"),
        TeenPattiPlayer("third", "Third"),
    ]
    game = TeenPattiGame(players)
    game.start(seed=21)
    actor = game.current_player
    opponent = game._next_active_after(game.current_player_index)
    folded = next(
        player for player in players
        if player.id not in {actor.id, opponent.id}
    )
    folded.folded = True

    assert len(game.active_players) == 2
    assert "show" in game.public_state(actor.id)["available_actions"]

    game.act(actor.id, "show")

    assert game.status == "finished"
    assert game.last_show["kind"] == "final"


def test_teen_patti_show_fee_rejection_does_not_partially_debit_players():
    players = [
        TeenPattiPlayer("first", "First"),
        TeenPattiPlayer("second", "Second"),
    ]
    game = TeenPattiGame(players)
    game.start(seed=12)
    actor = game.current_player
    target = game._next_active_after(game.current_player_index)
    target.coins = 0
    before_pot = game.pot
    before_coins = [player.coins for player in players]

    with pytest.raises(ValueError, match="Both players need enough coins"):
        game.act(actor.id, "show")

    assert game.status == "playing"
    assert game.pot == before_pot
    assert [player.coins for player in players] == before_coins


def test_teen_patti_private_hands_without_topups_and_persisted_history(
    monkeypatch, tmp_path
):
    host, history = build_client(tmp_path / "teen-patti.sqlite", monkeypatch)
    guest = TestClient(host.app)
    stranger = TestClient(host.app)
    sign_in(host, "tp-host", "tp-host@example.test")
    sign_in(guest, "tp-guest", "tp-guest@example.test")
    sign_in(stranger, "tp-outsider", "tp-outsider@example.test")
    with history.Session.begin() as session:
        host_account = session.scalar(
            select(User).where(User.google_sub == "tp-host")
        )
        guest_account = session.scalar(
            select(User).where(User.google_sub == "tp-guest")
        )
        host_account.picture = "https://images.example.test/host.png"
        guest_account.picture = "https://images.example.test/guest.png"

    account = host.get("/auth/me/profile")
    assert account.status_code == 200
    assert account.json()["email"] == "tp-host@example.test"
    assert account.json()["verified_email"] is True
    assert account.json()["stats"]["games_played"] == 0
    updated = host.patch(
        "/auth/me/profile",
        json={"display_name": "Table Boss", "status": "Cards before chores"},
        headers={"Origin": ORIGIN},
    )
    assert updated.status_code == 200
    assert updated.json()["display_name"] == "Table Boss"
    assert updated.json()["status"] == "Cards before chores"
    assert updated.json()["email"] == "tp-host@example.test"
    assert host.patch(
        "/auth/me/profile",
        json={"display_name": "   ", "status": ""},
        headers={"Origin": ORIGIN},
    ).status_code == 422

    created = host.post(
        "/teen-patti/rooms",
        json={"player_name": "Table Boss"},
        headers={"Origin": ORIGIN},
    )
    assert created.status_code == 200
    game_id = created.json()["game_id"]
    assert stranger.get(f"/teen-patti/rooms/{game_id}").status_code == 403
    joined = guest.post(
        f"/teen-patti/rooms/{game_id}/join",
        json={"player_name": "Guest"},
        headers={"Origin": ORIGIN},
    )
    assert joined.status_code == 200
    room_players = host.get(f"/teen-patti/rooms/{game_id}").json()["players"]
    assert {
        player["name"]: player["picture"] for player in room_players
    } == {
        "Table Boss": "https://images.example.test/host.png",
        "Guest": "https://images.example.test/guest.png",
    }
    assert all(player["coins"] == 100 for player in room_players)
    assert host.post(
        f"/teen-patti/rooms/{game_id}/start",
        json={"hands": 3},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    room_key = f"teen-patti:{game_id}"
    game = host.app.state.teen_patti_manager.store.data[room_key].game
    game.current_player_index = 0
    assert stranger.post(
        f"/teen-patti/rooms/{game_id}/spectate",
        headers={"Origin": ORIGIN},
    ).status_code == 200
    spectator_state = stranger.get(
        f"/teen-patti/rooms/{game_id}/state"
    ).json()
    assert spectator_state["your_hand"] is None
    assert spectator_state["available_actions"] == []
    assert stranger.post(
        f"/teen-patti/rooms/{game_id}/emote",
        json={"emote": "clap"},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    assert stranger.post(
        f"/teen-patti/rooms/{game_id}/dialogue",
        json={"custom_text": "Watching the hand"},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    tp_spectator_state = stranger.get(
        f"/teen-patti/rooms/{game_id}/state"
    ).json()
    assert any(
        item.get("player_name") == "Player"
        and item.get("custom_text") == "Watching the hand"
        for item in tp_spectator_state["recent_emotes"]
    )
    assert stranger.post(
        f"/teen-patti/rooms/{game_id}/action",
        json={"action": "fold"},
        headers={"Origin": ORIGIN},
    ).status_code == 403

    before_see = host.get(f"/teen-patti/rooms/{game_id}/state").json()
    assert before_see["your_hand"] is None
    assert len(before_see["players"]) == 2
    assert "cards" not in host.get(f"/teen-patti/rooms/{game_id}").text

    rejected_top_up = host.post(
        f"/teen-patti/rooms/{game_id}/action",
        json={"action": "top_up"},
        headers={"Origin": ORIGIN},
    )
    assert rejected_top_up.status_code == 422
    host_state = host.get(f"/teen-patti/rooms/{game_id}/state").json()
    assert host_state["your_hand"] is None
    host_player = next(
        player for player in host_state["players"]
        if player["id"] == created.json()["player_id"]
    )
    assert host_player["coins"] == 99
    assert "top_ups" not in host_player
    assert guest.get(f"/teen-patti/rooms/{game_id}/state").json()["your_hand"] is None

    assert host.post(
        f"/teen-patti/rooms/{game_id}/action",
        json={"action": "fold"},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    for hand_number in range(2):
        assert host.get(f"/teen-patti/rooms/{game_id}").json()["status"] == (
            "hand_complete"
        )
        next_hand_state = host.get(
            f"/teen-patti/rooms/{game_id}/state"
        ).json()
        assert next_hand_state["status"] == "finished"
        assert next_hand_state["hands_played"] == hand_number + 1
        assert host.post(
            f"/teen-patti/rooms/{game_id}/next-hand",
            headers={"Origin": ORIGIN},
        ).status_code == 200
        next_hand_state = host.get(
            f"/teen-patti/rooms/{game_id}/state"
        ).json()
        assert next_hand_state["status"] == "playing"
        game = host.app.state.teen_patti_manager.store.data[room_key].game
        game.current_player_index = 0
        assert next_hand_state["hands_played"] == hand_number + 1
        assert next(
            player for player in next_hand_state["players"]
            if player["id"] == created.json()["player_id"]
        )["coins"] == 98 - hand_number
        assert host.post(
            f"/teen-patti/rooms/{game_id}/action",
            json={"action": "fold"},
            headers={"Origin": ORIGIN},
        ).status_code == 200
    finished = guest.get(f"/teen-patti/rooms/{game_id}/state").json()
    assert finished["status"] == "finished"
    assert finished["hands_played"] == 3
    assert finished["winner_id"] == joined.json()["player_id"]
    assert all(player["cards"] is None for player in finished["players"])

    profile = host.get("/auth/me/profile").json()
    assert profile["stats"]["games_played"] == 1
    assert profile["stats"]["teen_patti_games"] == 1
    assert "teen_patti_top_ups" not in profile["stats"]
    assert "teen_patti_top_up_coins" not in profile["stats"]
    match = host.get("/auth/me/matches").json()[0]
    assert match["game_type"] == "teen_patti"
    assert "top_ups" not in match["my_game_data"]
    assert "top_up_coins" not in match["my_game_data"]
    assert match["game_data"]["hands_played"] == 3
    assert len(match["game_data"]["hand_results"]) == 3
    assert len(host.get("/auth/me/matches").json()) == 1

    rematch = host.post(
        f"/teen-patti/rooms/{game_id}/rematch",
        json={"hands": 5},
        headers={"Origin": ORIGIN},
    )
    assert rematch.status_code == 200
    rematch_state = host.get(f"/teen-patti/rooms/{game_id}/state").json()
    assert rematch_state["hands_played"] == 0
    assert rematch_state["hands_limit"] == 5
    assert next(
        player for player in rematch_state["players"]
        if player["id"] == created.json()["player_id"]
    )["coins"] == 99
    assert next(
        player for player in rematch_state["players"]
        if player["id"] == created.json()["player_id"]
    )["coins"] == 99


def test_teen_patti_eliminated_player_can_only_spectate(
    monkeypatch, tmp_path
):
    host, _ = build_client(tmp_path / "teen-patti-eliminated.sqlite", monkeypatch)
    guest = TestClient(host.app)
    third = TestClient(host.app)
    sign_in(host, "tp-eliminated-host", "eliminated-host@example.test")
    sign_in(guest, "tp-eliminated-guest", "eliminated-guest@example.test")
    sign_in(third, "tp-eliminated-third", "eliminated-third@example.test")

    created = host.post(
        "/teen-patti/rooms",
        json={"player_name": "Host"},
        headers={"Origin": ORIGIN},
    ).json()
    game_id = created["game_id"]
    for client, player_name in ((guest, "Guest"), (third, "Third")):
        assert client.post(
            f"/teen-patti/rooms/{game_id}/join",
            json={"player_name": player_name},
            headers={"Origin": ORIGIN},
        ).status_code == 200
    room_key = f"teen-patti:{game_id}"
    host.app.state.teen_patti_manager.store.data[room_key].players[0].coins = 3
    assert host.post(
        f"/teen-patti/rooms/{game_id}/start",
        json={"hands": 3},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    game = host.app.state.teen_patti_manager.store.data[room_key].game
    game.current_player_index = 0

    host.app.state.teen_patti_manager.store.data[room_key].players[0].coins = 0

    for client in (host, guest):
        assert client.post(
            f"/teen-patti/rooms/{game_id}/action",
            json={"action": "fold"},
            headers={"Origin": ORIGIN},
        ).status_code == 200

    out_room = host.get(f"/teen-patti/rooms/{game_id}").json()
    assert out_room["status"] == "hand_complete"
    assert out_room["is_eliminated"] is True
    out_state = host.get(f"/teen-patti/rooms/{game_id}/state").json()
    assert out_state["your_hand"] is None
    assert out_state["available_actions"] == []

    watched_state = host.get(f"/teen-patti/rooms/{game_id}/state").json()
    assert watched_state["status"] == "finished"
    assert watched_state["hands_played"] == 1
    assert watched_state["is_spectator"] is True
    assert watched_state["your_hand"] is None
    assert watched_state["available_actions"] == []


def test_drawing_guess_rooms_cover_word_privacy_rounds_ratings_and_history(
    monkeypatch, tmp_path
):
    host, history = build_client(tmp_path / "drawing-guess.sqlite", monkeypatch)
    guest = TestClient(host.app)
    spectator = TestClient(host.app)
    sign_in(host, "drawing-host", "drawing-host@example.test")
    sign_in(guest, "drawing-guest", "drawing-guest@example.test")
    sign_in(spectator, "drawing-spectator", "drawing-spectator@example.test")

    assert len(PROMPTS) >= 1000
    assert len(set(PROMPTS)) == len(PROMPTS)
    assert "solar system" in PROMPTS
    assert set(PROMPTS) == set(PROMPT_HINTS)
    assert all(
        len(hints) == 2 and all(hint.strip() for hint in hints)
        for hints in PROMPT_HINTS.values()
    )
    created = host.post(
        "/drawing-guess/rooms",
        json={"player_name": "Sketcher"},
        headers={"Origin": ORIGIN},
    )
    assert created.status_code == 200
    room_id = created.json()["game_id"]
    joined = guest.post(
        f"/drawing-guess/rooms/{room_id}/join",
        json={"player_name": "Guesser"},
        headers={"Origin": ORIGIN},
    )
    assert joined.status_code == 200
    assert spectator.post(
        f"/drawing-guess/rooms/{room_id}/spectate",
        headers={"Origin": ORIGIN},
    ).status_code == 200
    spectator_room = spectator.get(f"/drawing-guess/rooms/{room_id}").json()
    assert spectator_room["is_spectator"] is True
    assert len(spectator_room["spectators"]) == 1
    assert host.post(
        f"/drawing-guess/rooms/{room_id}/start",
        headers={"Origin": ORIGIN},
    ).status_code == 200

    room = host.app.state.drawing_manager.store.data[
        f"drawing-guess:{room_id}"
    ]
    drawer_client = host if room.drawer_order[0] == created.json()["player_id"] else guest
    guesser_client = guest if drawer_client is host else host
    drawer_state = drawer_client.get(
        f"/drawing-guess/rooms/{room_id}/state"
    ).json()
    guesser_state = guesser_client.get(
        f"/drawing-guess/rooms/{room_id}/state"
    ).json()
    assert room.status == "choosing"
    assert drawer_state["status"] == "choosing"
    assert len(drawer_state["word_choices"]) == 4
    assert 0 < drawer_state["selection_time_left"] <= 7
    assert len(set(drawer_state["word_choices"])) == 4
    assert guesser_state["word_choices"] == []
    assert drawer_state["word"] is None
    assert guesser_state["word"] is None
    assert guesser_state["hint"] is None
    spectator_state = spectator.get(
        f"/drawing-guess/rooms/{room_id}/state"
    ).json()
    assert spectator_state["is_spectator"] is True
    assert spectator_state["is_drawer"] is False
    assert spectator_state["word"] is None
    assert spectator_state["word_choices"] == []
    assert spectator.post(
        f"/drawing-guess/rooms/{room_id}/chat",
        json={"text": "Watching the sketch"},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    spectator_state = spectator.get(
        f"/drawing-guess/rooms/{room_id}/state"
    ).json()
    assert any(
        message["type"] == "chat"
        and message["player_name"] == "Player"
        and message["text"] == "Watching the sketch"
        for message in spectator_state["messages"]
    )
    assert spectator.post(
        f"/drawing-guess/rooms/{room_id}/guess",
        json={"guess": "spoiler attempt"},
        headers={"Origin": ORIGIN},
    ).status_code == 403

    chosen_word = drawer_state["word_choices"][0]
    denied_choice = guesser_client.post(
        f"/drawing-guess/rooms/{room_id}/choose-word",
        json={"word": chosen_word},
        headers={"Origin": ORIGIN},
    )
    assert denied_choice.status_code == 403
    invalid_choice = drawer_client.post(
        f"/drawing-guess/rooms/{room_id}/choose-word",
        json={"word": "not one of the choices"},
        headers={"Origin": ORIGIN},
    )
    assert invalid_choice.status_code == 409
    assert drawer_client.post(
        f"/drawing-guess/rooms/{room_id}/choose-word",
        json={"word": chosen_word},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    drawer_state = drawer_client.get(
        f"/drawing-guess/rooms/{room_id}/state"
    ).json()
    guesser_state = guesser_client.get(
        f"/drawing-guess/rooms/{room_id}/state"
    ).json()
    assert drawer_state["status"] == "playing"
    assert drawer_state["word"] == chosen_word
    assert guesser_state["word"] is None

    room.turn_started_at = time.time() - 21
    first_hint = guesser_client.get(
        f"/drawing-guess/rooms/{room_id}/state"
    ).json()["hint"]
    assert first_hint == PROMPT_HINTS[chosen_word][0]
    room.turn_started_at = time.time() - 41
    second_hint = guesser_client.get(
        f"/drawing-guess/rooms/{room_id}/state"
    ).json()["hint"]
    assert second_hint.startswith(PROMPT_HINTS[chosen_word][1])
    room.turn_started_at = time.time()

    stroke_response = drawer_client.post(
        f"/drawing-guess/rooms/{room_id}/stroke",
        json={
            "points": [{"x": 0.1, "y": 0.2}, {"x": 0.7, "y": 0.8}],
            "color": "#ef476f",
            "width": 8,
        },
        headers={"Origin": ORIGIN},
    )
    assert stroke_response.status_code == 200
    denied_stroke = guesser_client.post(
        f"/drawing-guess/rooms/{room_id}/stroke",
        json={
            "points": [{"x": 0.1, "y": 0.2}, {"x": 0.7, "y": 0.8}],
            "color": "#ef476f",
            "width": 8,
        },
        headers={"Origin": ORIGIN},
    )
    assert denied_stroke.status_code == 403
    assert guesser_client.post(
        f"/drawing-guess/rooms/{room_id}/guess",
        json={"guess": "not the answer"},
        headers={"Origin": ORIGIN},
    ).json()["correct"] is False
    correct_guess = guesser_client.post(
        f"/drawing-guess/rooms/{room_id}/guess",
        json={"guess": drawer_state["word"].upper()},
        headers={"Origin": ORIGIN},
    )
    assert correct_guess.status_code == 200
    assert correct_guess.json()["correct"] is True
    rating_state = guesser_client.get(
        f"/drawing-guess/rooms/{room_id}/state"
    ).json()
    assert rating_state["status"] == "rating"
    assert rating_state["round_result"]["word"] == drawer_state["word"]
    assert rating_state["round_result"]["strokes"][0]["color"] == "#ef476f"
    assert rating_state["players"]
    assert guesser_client.post(
        f"/drawing-guess/rooms/{room_id}/rate",
        json={"rating": 5},
        headers={"Origin": ORIGIN},
    ).status_code == 200

    room.rating_started_at = time.time() - 8
    next_state = host.get(
        f"/drawing-guess/rooms/{room_id}/state"
    ).json()
    assert next_state["status"] == "choosing"
    assert next_state["rounds_played"] == 1
    assert next_state["word_choices"] == (
        [choice["word"] for choice in room.word_choices]
        if next_state["is_drawer"] else []
    )
    second_drawer_id = room.drawer_order[room.drawer_index]
    second_drawer_client = (
        host if second_drawer_id == created.json()["player_id"] else guest
    )
    second_choices = list(room.word_choices)
    room.selection_started_at = time.time() - 8
    second_turn = second_drawer_client.get(
        f"/drawing-guess/rooms/{room_id}/state"
    ).json()
    assert second_turn["status"] == "playing"
    assert second_turn["word"] in [choice["word"] for choice in second_choices]
    assert second_turn["time_left"] == 60
    room.turn_started_at = time.time() - 61
    second_rating = guest.get(
        f"/drawing-guess/rooms/{room_id}/state"
    ).json()
    assert second_rating["status"] == "rating"
    rate_client = host if second_rating["drawer_id"] != created.json()["player_id"] else guest
    assert rate_client.post(
        f"/drawing-guess/rooms/{room_id}/rate",
        json={"rating": 4},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    room.rating_started_at = time.time() - 8
    final_state = host.get(
        f"/drawing-guess/rooms/{room_id}/state"
    ).json()
    assert final_state["status"] == "finished"
    assert len(history.by_user(
        host.app.state.auth.identity_for_token(
            host.cookies.get("bluff_session")
        ).user_id
    )) == 1
    assert history.by_user(
        host.app.state.auth.identity_for_token(
            host.cookies.get("bluff_session")
        ).user_id
    )[0]["game_type"] == "drawing_guess"


def test_friends_and_room_invites_are_private_and_actionable(
    monkeypatch, tmp_path
):
    host, _ = build_client(tmp_path / "friends.sqlite", monkeypatch)
    friend = TestClient(host.app)
    stranger = TestClient(host.app)
    sign_in(host, "social-host", "social-host@example.test")
    sign_in(friend, "social-friend", "social-friend@example.test")
    sign_in(stranger, "social-stranger", "social-stranger@example.test")

    host_social = host.get("/social/me").json()
    friend_social = friend.get("/social/me").json()
    assert host_social["friend_code"].startswith("PA")
    assert "email" not in host_social
    requested = friend.post(
        "/social/requests",
        json={"friend_code": host_social["friend_code"].lower()},
        headers={"Origin": ORIGIN},
    )
    assert requested.status_code == 200
    incoming = host.get("/social/me").json()["incoming_requests"]
    assert incoming[0]["display_name"] == "Player"
    accepted = host.post(
        f"/social/requests/{requested.json()['request_id']}/respond",
        json={"accept": True},
        headers={"Origin": ORIGIN},
    )
    assert accepted.status_code == 200
    friend_id = host.app.state.auth.identity_for_token(
        friend.cookies.get("bluff_session")
    ).user_id
    host_id = host.app.state.auth.identity_for_token(
        host.cookies.get("bluff_session")
    ).user_id
    assert host.get("/social/me").json()["friends"][0]["id"] == friend_id
    assert friend_social["friend_code"] != host_social["friend_code"]

    room = host.post(
        "/games",
        json={"player_name": "Host"},
        headers={"Origin": ORIGIN},
    ).json()
    assert stranger.post(
        f"/games/{room['game_id']}/join",
        json={"player_name": "Stranger"},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    non_friend = stranger.post(
        "/social/invites",
        json={
            "recipient_id": host_id,
            "game_type": "bluff",
            "room_code": room["game_id"],
        },
        headers={"Origin": ORIGIN},
    )
    assert non_friend.status_code == 403
    host_social = host.get("/social/me").json()
    friend_id = host_social["friends"][0]["id"]
    sent = host.post(
        "/social/invites",
        json={
            "recipient_id": friend_id,
            "game_type": "bluff",
            "room_code": room["game_id"],
        },
        headers={"Origin": ORIGIN},
    )
    assert sent.status_code == 200
    inbox = friend.get("/social/invites").json()
    assert inbox[0]["direction"] == "incoming"
    assert inbox[0]["room_code"] == room["game_id"]
    joined_invite = friend.post(
        f"/social/invites/{sent.json()['invite_id']}/respond",
        json={"accept": True},
        headers={"Origin": ORIGIN},
    )
    assert joined_invite.status_code == 200
    assert joined_invite.json() == {
        "accepted": True,
        "game_type": "bluff",
        "room_code": room["game_id"],
    }

    teen_room = host.post(
        "/teen-patti/rooms",
        json={"player_name": "Host"},
        headers={"Origin": ORIGIN},
    ).json()
    teen_invite = host.post(
        "/social/invites",
        json={
            "recipient_id": friend_id,
            "game_type": "teen_patti",
            "room_code": teen_room["game_id"],
        },
        headers={"Origin": ORIGIN},
    )
    assert teen_invite.status_code == 200
    teen_inbox = friend.get("/social/invites").json()
    assert any(
        invite["game_type"] == "teen_patti"
        and invite["room_code"] == teen_room["game_id"]
        for invite in teen_inbox
    )
    seep_room = host.post(
        "/seep/rooms",
        json={"player_name": "Host"},
        headers={"Origin": ORIGIN},
    ).json()
    seep_invite = host.post(
        "/social/invites",
        json={
            "recipient_id": friend_id,
            "game_type": "seep",
            "room_code": seep_room["game_id"],
        },
        headers={"Origin": ORIGIN},
    )
    assert seep_invite.status_code == 200


def test_seep_room_modes_spectating_bidding_and_chat(monkeypatch, tmp_path):
    host, history = build_client(tmp_path / "seep-api.sqlite", monkeypatch)
    guest = TestClient(host.app)
    spectator = TestClient(host.app)
    sign_in(host, "seep-host", "seep-host@example.test")
    sign_in(guest, "seep-guest", "seep-guest@example.test")
    sign_in(spectator, "seep-spectator", "seep-spectator@example.test")

    created = host.post(
        "/seep/rooms",
        json={"player_name": "Host"},
        headers={"Origin": ORIGIN},
    )
    assert created.status_code == 200
    room_id = created.json()["game_id"]
    joined = guest.post(
        f"/seep/rooms/{room_id}/join",
        json={"player_name": "Guest"},
        headers={"Origin": ORIGIN},
    )
    assert joined.status_code == 200
    assert host.post(
        f"/seep/rooms/{room_id}/start",
        json={"mode": "2v2"},
        headers={"Origin": ORIGIN},
    ).status_code == 409
    assert spectator.post(
        f"/seep/rooms/{room_id}/spectate",
        headers={"Origin": ORIGIN},
    ).status_code == 200
    public_room = spectator.get(f"/seep/rooms/{room_id}").json()
    assert public_room["is_spectator"] is True
    assert len(public_room["spectators"]) == 1
    assert host.post(
        f"/seep/rooms/{room_id}/start",
        json={"mode": "1v1"},
        headers={"Origin": ORIGIN},
    ).status_code == 200

    clients = {
        created.json()["player_id"]: host,
        joined.json()["player_id"]: guest,
    }
    spectator_state = spectator.get(f"/seep/rooms/{room_id}/state").json()
    assert spectator_state["status"] == "bidding"
    assert spectator_state["is_spectator"] is True
    assert spectator_state["your_hand"] is None
    assert spectator_state["available_actions"] == []
    bidder_client = clients[spectator_state["bidder_id"]]
    bidder_state = bidder_client.get(f"/seep/rooms/{room_id}/state").json()
    bid = bidder_state["bid_options"][0]
    assert bidder_client.post(
        f"/seep/rooms/{room_id}/bid",
        json={"bid_value": bid},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    opening_state = bidder_client.get(f"/seep/rooms/{room_id}/state").json()
    rank_for_bid = {11: "J", 12: "Q", 13: "K"}.get(bid, str(bid))
    bid_card = next(card for card in opening_state["your_hand"] if card[:-1] == rank_for_bid)
    seep_room = host.app.state.seep_manager.store.data[f"seep:{room_id}"]
    seep_room.game.floor = ["AC", "AD", "AH", "AS"]
    seep_room.game.current_player.cards = [bid_card, "2C", "3D", "4H"]
    assert bidder_client.post(
        f"/seep/rooms/{room_id}/action",
        json={"action": "throw", "card": bid_card, "floor_ids": []},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    playing_state = host.get(f"/seep/rooms/{room_id}/state").json()
    assert playing_state["status"] == "playing"
    assert all("card" not in event for event in playing_state["recent_events"])

    assert spectator.post(
        f"/seep/rooms/{room_id}/chat",
        json={"text": "Watching the floor"},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    watched = spectator.get(f"/seep/rooms/{room_id}/state").json()
    assert any(
        event.get("player_name") == "Player"
        and event.get("custom_text") == "Watching the floor"
        for event in watched["recent_emotes"]
    )
    assert spectator.post(
        f"/seep/rooms/{room_id}/action",
        json={"action": "throw", "card": "2C", "floor_ids": []},
        headers={"Origin": ORIGIN},
    ).status_code == 403

    room = host.app.state.seep_manager.store.data[f"seep:{room_id}"]
    game = room.game
    winner_index = next(index for index in range(len(game.players)) if index % 2 == 0)
    winner = game.players[winner_index]
    for player in game.players:
        player.cards = []
    winner.cards = ["2C"]
    game.floor = []
    game.houses = []
    game.current_player_index = winner_index
    game.team_scores = {0: 99, 1: 0}
    game.team_captures = {
        0: ["KS", "8S"],
        1: ["10S", "10D", "4S"],
    }
    game.deal_stage = 2
    game.pending_deck = []
    winner_user_id = room.seat_users[winner.id]
    completed = asyncio.run(
        host.app.state.seep_manager.act(
            room_id,
            winner_user_id,
            "throw",
            "2C",
        )
    )
    assert completed.status == "baazi_complete"
    losing_player = next(
        player
        for index, player in enumerate(game.players)
        if game._team(index) != game.winner_team
    )
    losing_client = clients[losing_player.id]
    assert losing_client.post(
        f"/seep/rooms/{room_id}/next-deal",
        json={"dealer_player_id": winner.id},
        headers={"Origin": ORIGIN},
    ).status_code == 409
    assert losing_client.post(
        f"/seep/rooms/{room_id}/next-deal",
        json={"dealer_player_id": losing_player.id},
        headers={"Origin": ORIGIN},
    ).status_code == 200
    next_baazi = losing_client.get(f"/seep/rooms/{room_id}/state").json()
    assert next_baazi["status"] == "bidding"
    assert next_baazi["baazi_number"] == 2
    assert next_baazi["team_scores"] == {"0": 0, "1": 0}
    saved_match = history.by_user(winner_user_id)[0]
    assert saved_match["game_type"] == "seep"
    assert saved_match["game_data"]["winner_team"] == 0
    assert saved_match["my_game_data"]["team"] == 0
    winner_client = host if winner_user_id == host.app.state.auth.identity_for_token(host.cookies.get("bluff_session")).user_id else guest
    winner_stats = winner_client.get("/auth/me/profile").json()["stats"]
    assert winner_stats["seep_games"] == 1
    assert winner_stats["seep_wins"] == 1


def test_username_setup_is_unique_and_immutable(monkeypatch, tmp_path):
    first, _ = build_client(tmp_path / "username-first.sqlite", monkeypatch)
    second = TestClient(first.app)
    sign_in(first, "username-first", "first@example.test")
    sign_in(second, "username-second", "second@example.test")

    assert first.post(
        "/auth/me/username",
        json={"username": "Rahul07"},
        headers={"Origin": ORIGIN},
    ).status_code == 200

    profile = first.get("/auth/me/profile").json()
    assert profile["username"] == "Rahul07"
    assert profile["username_set"] is True

    assert second.post(
        "/auth/me/username",
        json={"username": "RahUl07"},
        headers={"Origin": ORIGIN},
    ).status_code == 409

    assert first.post(
        "/auth/me/username",
        json={"username": "differentname"},
        headers={"Origin": ORIGIN},
    ).status_code == 409


def test_seat_profile_and_friend_request_work_for_real_players(monkeypatch, tmp_path):
    owner, _ = build_client(tmp_path / "seat-actions.sqlite", monkeypatch)
    guest = TestClient(owner.app)
    sign_in(owner, "seat-owner", "seat-owner@example.test")
    sign_in(guest, "seat-guest", "seat-guest@example.test")

    created = owner.post(
        "/games",
        json={"player_name": "Owner"},
        headers={"Origin": ORIGIN},
    )
    assert created.status_code == 200
    room_id = created.json()["game_id"]
    guest_player_id = guest.post(
        f"/games/{room_id}/join",
        json={"player_name": "Guest"},
        headers={"Origin": ORIGIN},
    ).json()["player_id"]

    profile = owner.post(
        "/social/seat/profile",
        json={"game_type": "bluff", "room_code": room_id, "player_id": guest_player_id},
        headers={"Origin": ORIGIN},
    )
    assert profile.status_code == 200
    assert profile.json()["display_name"]
    assert "stats" in profile.json()

    request = owner.post(
        "/social/seat/friend",
        json={"game_type": "bluff", "room_code": room_id, "player_id": guest_player_id},
        headers={"Origin": ORIGIN},
    )
    assert request.status_code == 200
    assert request.json()["sent"] is True


def _open_search_window(room):
    room.bot_arrivals = [0.0, 0.0, 0.0, 0.0]
    room.matchmaking_deadline = 0


def test_quick_match_lobby_is_hostless_and_fills_with_bots(monkeypatch, tmp_path):
    client, _ = build_client(tmp_path / "quick-match.sqlite", monkeypatch)
    sign_in(client, "quick-player", "quick@example.test")

    matched = client.post(
        "/games/matchmaking/quick",
        json={"player_name": "Rahul07", "deck_count": 1},
        headers={"Origin": ORIGIN},
    )
    assert matched.status_code == 200
    room_id = matched.json()["game_id"]
    player_id = matched.json()["player_id"]

    room = client.get(f"/games/{room_id}").json()
    assert room["matchmaking"] is True
    assert room["is_host"] is False
    assert room["search_seconds_left"] > 0
    assert room["status"] == "waiting"

    kick = client.post(
        f"/games/{room_id}/players/{player_id}/kick",
        json={},
        headers={"Origin": ORIGIN},
    )
    assert kick.status_code == 403
    start = client.post(f"/games/{room_id}/start", headers={"Origin": ORIGIN})
    assert start.status_code == 403

    stored_room = client.app.state.manager.store.data[room_id]
    _open_search_window(stored_room)
    lobby_poll = client.get(f"/games/{room_id}")
    assert lobby_poll.status_code == 200
    assert stored_room.game is not None, lobby_poll.json()
    state = client.get(f"/games/{room_id}/state")
    assert state.status_code == 200, state.json()
    assert state.json()["status"] == "playing"
    bots = sum(player["is_bot"] for player in state.json()["players"])
    assert 3 <= bots <= 4
    assert state.json()["turn_limit_seconds"] == 25
    names = [player["name"].casefold() for player in state.json()["players"]]
    assert len(set(names)) == len(names)


def test_bot_profile_card_is_complete(monkeypatch, tmp_path):
    client, _ = build_client(tmp_path / "bot-profile.sqlite", monkeypatch)
    sign_in(client, "profile-player", "profile@example.test")
    matched = client.post(
        "/games/matchmaking/quick",
        json={"player_name": "Rahul07", "deck_count": 1},
        headers={"Origin": ORIGIN},
    ).json()
    room_id = matched["game_id"]
    stored_room = client.app.state.manager.store.data[room_id]
    _open_search_window(stored_room)
    client.get(f"/games/{room_id}")
    bot_id = next(iter(stored_room.bot_players))
    card = client.post(
        "/social/seat/profile",
        json={"game_type": "bluff", "room_code": room_id, "player_id": bot_id},
        headers={"Origin": ORIGIN},
    )
    assert card.status_code == 200, card.json()
    profile = card.json()
    assert profile["display_name"] and profile["picture"] and profile["status"]
    assert profile["stats"]["games_played"] > 0
    assert profile["level"] >= 1 and profile["title"]
    same_again = client.post(
        "/social/seat/profile",
        json={"game_type": "bluff", "room_code": room_id, "player_id": bot_id},
        headers={"Origin": ORIGIN},
    ).json()
    assert same_again == profile
    friend = client.post(
        "/social/seat/friend",
        json={"game_type": "bluff", "room_code": room_id, "player_id": bot_id},
        headers={"Origin": ORIGIN},
    )
    assert friend.status_code == 409


def test_bluff_bots_play_a_full_match(monkeypatch, tmp_path):
    client, _ = build_client(tmp_path / "bot-match.sqlite", monkeypatch)
    sign_in(client, "bot-match-player", "botmatch@example.test")
    matched = client.post(
        "/games/matchmaking/quick",
        json={"player_name": "Rahul07", "deck_count": 1},
        headers={"Origin": ORIGIN},
    ).json()
    room_id = matched["game_id"]
    manager = client.app.state.manager
    room = manager.store.data[room_id]
    _open_search_window(room)
    client.get(f"/games/{room_id}")
    human_id = matched["player_id"]
    for _ in range(4000):
        if room.game.status.value == "finished":
            break
        room.bot_act_at = 0
        current = room.game.current_player
        if current.id == human_id:
            actions = room.game.available_actions(human_id)
            if "skip" in actions:
                room.game.skip(human_id)
            elif "close_round" in actions:
                room.game.close_round(human_id)
            else:
                rank = room.game.current_rank or room.game.current_player.hand[0].rank
                room.game.play(human_id, [0], None if room.game.current_rank else rank)
            room.bot_act_at = None
        client.get(f"/games/{room_id}/state")
    assert room.game.status.value == "finished"


def test_teen_patti_quick_match_adds_bots_and_runs_the_clock(monkeypatch, tmp_path):
    client, _ = build_client(tmp_path / "quick-tp.sqlite", monkeypatch)
    sign_in(client, "quick-tp-player", "quick-tp@example.test")

    matched = client.post(
        "/teen-patti/rooms/matchmaking/quick",
        json={"hands": 3},
        headers={"Origin": ORIGIN},
    )
    assert matched.status_code == 200
    room_id = matched.json()["game_id"]

    room = client.get(f"/teen-patti/rooms/{room_id}").json()
    assert room["matchmaking"] is True
    assert room["is_host"] is False
    start = client.post(
        f"/teen-patti/rooms/{room_id}/start",
        json={"hands": 5},
        headers={"Origin": ORIGIN},
    )
    assert start.status_code == 403

    stored = client.app.state.teen_patti_manager.store.data[f"teen-patti:{room_id}"]
    _open_search_window(stored)
    client.get(f"/teen-patti/rooms/{room_id}")
    state = client.get(f"/teen-patti/rooms/{room_id}/state").json()
    assert state["status"] == "playing"
    assert state["hands_limit"] == 3
    assert state["turn_limit_seconds"] == 25
    assert 0 < state["turn_seconds_left"] <= 25
    assert 3 <= sum(item["is_bot"] for item in state["players"]) <= 4

    human_id = matched.json()["player_id"]
    for _ in range(800):
        if stored.status != "playing":
            break
        stored.bot_act_at = 0
        if stored.game.current_player.id == human_id and stored.game.pending_show is None:
            stored.turn_deadline = 0
        client.get(f"/teen-patti/rooms/{room_id}/state")
    assert stored.status in ("hand_complete", "finished")


def test_seep_quick_match_seats_bots_and_plays_on(monkeypatch, tmp_path):
    client, _ = build_client(tmp_path / "quick-seep.sqlite", monkeypatch)
    sign_in(client, "quick-seep-player", "quick-seep@example.test")
    matched = client.post("/seep/rooms/matchmaking/quick", headers={"Origin": ORIGIN})
    assert matched.status_code == 200
    room_id = matched.json()["game_id"]
    room = client.get(f"/seep/rooms/{room_id}").json()
    assert room["matchmaking"] is True and room["is_host"] is False

    stored = client.app.state.seep_manager.store.data[f"seep:{room_id}"]
    _open_search_window(stored)
    client.get(f"/seep/rooms/{room_id}")
    state = client.get(f"/seep/rooms/{room_id}/state")
    assert state.status_code == 200, state.json()
    data = state.json()
    assert data["status"] in ("bidding", "opening", "playing")
    assert len(data["players"]) in (2, 4)
    assert sum(item["is_bot"] for item in data["players"]) == len(data["players"]) - 1

    game = stored.game
    for _ in range(600):
        if game.status in ("hand_complete", "baazi_complete", "finished"):
            break
        game.turn_started_at = 1
        client.get(f"/seep/rooms/{room_id}/state")
    assert game.status in ("hand_complete", "baazi_complete", "finished")


def test_seep_quick_match_honors_requested_head_to_head_mode(monkeypatch, tmp_path):
    client, _ = build_client(tmp_path / "quick-seep-1v1.sqlite", monkeypatch)
    sign_in(client, "quick-seep-1v1", "quick-seep-1v1@example.test")

    matched = client.post(
        "/seep/rooms/matchmaking/quick",
        json={"mode": "1v1"},
        headers={"Origin": ORIGIN},
    )
    assert matched.status_code == 200
    room_id = matched.json()["game_id"]
    stored = client.app.state.seep_manager.store.data[f"seep:{room_id}"]
    assert stored.matchmaking_mode == "1v1"
    assert client.get(f"/seep/rooms/{room_id}").json()["max_seats"] == 2

    _open_search_window(stored)
    state = client.get(f"/seep/rooms/{room_id}/state").json()
    assert state["mode"] == "1v1"
    assert len(state["players"]) == 2


def test_drawing_quick_match_is_disabled(monkeypatch, tmp_path):
    client, _ = build_client(tmp_path / "quick-draw.sqlite", monkeypatch)
    sign_in(client, "quick-draw-player", "quick-draw@example.test")
    matched = client.post("/drawing-guess/rooms/matchmaking/quick", headers={"Origin": ORIGIN})
    assert matched.status_code == 409
    assert "room-only" in matched.json()["detail"]


def test_all_games_share_a_25_second_turn_clock():
    from bluff_game.config import SEEP_TURN_SECONDS, TEEN_PATTI_TURN_SECONDS

    assert TURN_SECONDS == SEEP_TURN_SECONDS == TEEN_PATTI_TURN_SECONDS == 25


def test_admin_is_immune_to_reports(monkeypatch, tmp_path):
    client, history = build_client(tmp_path / "admin-immune.sqlite", monkeypatch)
    sign_in(client, "admin-user", "architdogra07@gmail.com")
    admin = client.app.state.auth

    reporter = TestClient(client.app)
    sign_in(reporter, "reporter-user", "reporter@example.test")

    with history.Session.begin() as session:
        admin_user = session.scalar(select(User).where(User.google_sub == "admin-user"))
        reporter_user = session.scalar(select(User).where(User.google_sub == "reporter-user"))
        admin_user_id = admin_user.id
        reporter_user_id = reporter_user.id

    result = admin.report_player(
        reporter_user_id,
        admin_user_id,
        "bluff",
        "ABCDE",
        "cheating",
        "",
    )
    assert result["immune"] is True
    assert result["banned"] is False
    with history.Session.begin() as session:
        reloaded_admin = session.get(User, admin_user_id)
        assert reloaded_admin.banned_at is None


def test_chat_text_is_cleaned(monkeypatch, tmp_path):
    from bluff_game.api.schemas import DrawingChatRequest, SeepChatRequest

    drawing = DrawingChatRequest(text="  hello\nworld  ")
    seep = SeepChatRequest(text="DROP TABLE players; --  ")
    assert drawing.text == "hello world"
    assert seep.text == "DROP TABLE players; --"


def test_announcement_and_friend_request_notification_counts(monkeypatch, tmp_path):
    admin, history = build_client(tmp_path / "announcement.sqlite", monkeypatch)
    friend = TestClient(admin.app)
    sign_in(admin, "announcement-admin", "architdogra07@gmail.com")
    sign_in(friend, "friend-recipient", "friend@example.test")

    created = admin.post(
        "/analytics/announcements",
        json={"title": "Server update", "message": "New rooms are open.", "pinned": True},
        headers={"Origin": ORIGIN},
    )
    assert created.status_code == 200

    listed = friend.get("/analytics/announcements").json()
    assert listed["unread_count"] == 1
    assert listed["announcements"][0]["title"] == "Server update"

    requester = TestClient(admin.app)
    sign_in(requester, "friend-requester", "requester@example.test")
    friend_code = friend.get("/social/me").json()["friend_code"]
    sent = requester.post(
        "/social/requests",
        json={"friend_code": friend_code},
        headers={"Origin": ORIGIN},
    )
    assert sent.status_code == 200
    assert friend.get("/social/me").json()["incoming_request_count"] == 1

    marked = friend.post(
        "/analytics/announcements/read",
        json={},
        headers={"Origin": ORIGIN},
    )
    assert marked.status_code == 200
    assert friend.get("/analytics/announcements").json()["unread_count"] == 0


def test_weekly_unique_reports_ban_account_and_presence_is_tracked(monkeypatch, tmp_path):
    client, history = build_client(tmp_path / "moderation.sqlite", monkeypatch)
    sign_in(client, "moderation-target", "target@example.test")
    target_user = history.Session

    with history.Session.begin() as session:
        target = session.scalar(select(User).where(User.google_sub == "moderation-target"))
        target_id = target.id

    reporter_ids = []
    for index in range(10):
        reporter = TestClient(client.app)
        sign_in(reporter, f"moderation-report-{index}", f"report-{index}@example.test")
        with history.Session.begin() as session:
            reporter_user = session.scalar(
                select(User).where(User.google_sub == f"moderation-report-{index}")
            )
            reporter_ids.append(reporter_user.id)

    from bluff_game.auth import PlayerReport
    for reporter_id in reporter_ids:
        result = client.app.state.auth.report_player(
            reporter_id,
            target_id,
            "bluff",
            "ABCDE",
            "cheating",
            "Repeated exploit",
        )

    with history.Session.begin() as session:
        target = session.get(User, target_id)
        assert target.banned_at is not None

    assert client.get("/auth/me").status_code == 401

    presence_client, _ = build_client(tmp_path / "presence.sqlite", monkeypatch)
    sign_in(presence_client, "presence-player", "presence@example.test")
    profile = presence_client.get("/auth/me/profile").json()
    assert profile["display_name"]
