import time

from fastapi import APIRouter, Depends, Request

from ..bot_identities import bot_public_profile
from .auth_routes import signed_in_identity
from .routes import fail
from .schemas import FriendCodeRequest, GameInviteRequest, PlayerReportRequest, RespondRequest, SeatRequest

router = APIRouter(prefix="/social", tags=["social"])


async def resolve_seat(request: Request, body: SeatRequest, identity):
    """-> (room, user_id of the seat, or None for a computer-controlled seat)."""
    if body.game_type == "bluff":
        room, _ = await request.app.state.manager.get_for_room_user(body.room_code, identity.user_id)
    elif body.game_type == "teen_patti":
        room, _ = await request.app.state.teen_patti_manager.get_for_user(body.room_code, identity.user_id)
    elif body.game_type == "drawing_guess":
        room, _ = await request.app.state.drawing_manager._get_for_room_user(body.room_code, identity.user_id)
    else:
        room, _ = await request.app.state.seep_manager.get_for_room_user(body.room_code, identity.user_id)

    if body.player_id in getattr(room, "bot_players", set()):
        return room, None
    if body.player_id not in getattr(room, "seat_users", {}):
        raise KeyError("That player is not seated at this table.")
    return room, room.seat_users[body.player_id]


async def resolve_seat_user(request: Request, body: SeatRequest, identity):
    room, target_id = await resolve_seat(request, body, identity)
    if target_id is None or target_id.startswith("guest_"):
        raise ValueError("This player can't receive friend requests or reports.")
    return target_id


@router.post("/seat/profile")
async def seat_profile(body: SeatRequest, request: Request, identity=Depends(signed_in_identity)):
    try:
        room, target_id = await resolve_seat(request, body, identity)
        if target_id is None:
            return bot_public_profile(body.player_id, room.seat_profiles.get(body.player_id, {}))
        if target_id.startswith("guest_"):
            profile = room.seat_profiles.get(body.player_id, {})
            return {
                "id": target_id,
                "username": profile.get("display_name", "Guest"),
                "display_name": profile.get("display_name", "Guest"),
                "picture": None,
                "guest": True,
                "stats": {},
            }
        profile = request.app.state.auth.public_profile_for_user(target_id)
        if profile is None:
            raise KeyError("The player account was not found.")
        return profile
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/seat/friend")
async def seat_friend(body: SeatRequest, request: Request, identity=Depends(signed_in_identity)):
    try:
        target_id = await resolve_seat_user(request, body, identity)
        return {"sent": True, **request.app.state.auth.send_friend_request_to_user(identity.user_id, target_id)}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/seat/report")
async def seat_report(body: PlayerReportRequest, request: Request, identity=Depends(signed_in_identity)):
    try:
        target_id = await resolve_seat_user(request, body, identity)
        target_profile = request.app.state.auth.public_profile_for_user(target_id)
        result = request.app.state.auth.report_player(
            identity.user_id,
            target_id,
            body.game_type,
            body.room_code,
            body.reason,
            body.details.strip(),
        )
        reason_labels = {
            "abusive_language": "abusive language",
            "cheating": "using cheats or exploiting",
            "intentional_harm": "intentional harm to gameplay",
            "spam": "spam or repeated disruption",
            "impersonation": "impersonation",
            "other": "other misconduct",
        }
        event = {
            "kind": "report",
            "target_id": target_id,
            "target_name": (target_profile or {}).get("display_name", "A player"),
            "reason": reason_labels[body.reason],
            "created_at": time.time(),
        }
        if body.game_type == "bluff":
            room = await request.app.state.manager.get(body.room_code)
            await request.app.state.manager.store.publish_emote(room.id, event)
        elif body.game_type == "teen_patti":
            room = await request.app.state.teen_patti_manager.get(body.room_code)
            await request.app.state.teen_patti_manager.store.publish_emote(
                request.app.state.teen_patti_manager._key(room.id), event
            )
        elif body.game_type == "drawing_guess":
            room = await request.app.state.drawing_manager.get(body.room_code)
            await request.app.state.drawing_manager.store.publish_emote(
                request.app.state.drawing_manager._key(room.id), event
            )
            room.messages.append({
                "id": f"report-{result['report_id']}",
                "type": "system",
                "player_name": "MODERATION NOTICE",
                "text": f"REPORT: {target_profile.get('display_name', 'A player')} · {reason_labels[body.reason].upper()}",
                "created_at": time.time(),
            })
            room.messages = room.messages[-50:]
            await request.app.state.drawing_manager.save(room)
        else:
            room = await request.app.state.seep_manager.get(body.room_code)
            await request.app.state.seep_manager.store.publish_emote(
                request.app.state.seep_manager._key(room.id), event
            )
        return result
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.get("/me")
def social_data(request: Request, identity=Depends(signed_in_identity)):
    result = request.app.state.auth.social_data(identity.user_id)
    if result is None:
        raise fail(KeyError("Account not found."))
    return result


@router.get("/leaderboard")
def friends_leaderboard(request: Request, identity=Depends(signed_in_identity)):
    result = request.app.state.auth.friends_leaderboard(identity.user_id)
    if result is None:
        raise fail(KeyError("Account not found."))
    return result


@router.post("/requests")
def send_friend_request(
    body: FriendCodeRequest,
    request: Request,
    identity=Depends(signed_in_identity),
):
    try:
        result = request.app.state.auth.send_friend_request(
            identity.user_id,
            body.friend_code,
        )
        return {"sent": True, **result}
    except (KeyError, PermissionError, ValueError) as error:
        raise fail(error) from error


@router.post("/requests/{request_id}/respond")
def respond_friend_request(
    request_id: str,
    body: RespondRequest,
    request: Request,
    identity=Depends(signed_in_identity),
):
    try:
        return request.app.state.auth.respond_friend_request(
            identity.user_id,
            request_id,
            body.accept,
        )
    except (KeyError, PermissionError, ValueError) as error:
        raise fail(error) from error


@router.delete("/friends/{friend_id}")
def remove_friend(
    friend_id: str,
    request: Request,
    identity=Depends(signed_in_identity),
):
    try:
        return request.app.state.auth.remove_friend(identity.user_id, friend_id)
    except (KeyError, PermissionError, ValueError) as error:
        raise fail(error) from error


@router.get("/invites")
def game_invites(request: Request, identity=Depends(signed_in_identity)):
    return request.app.state.auth.game_invites(identity.user_id)


@router.post("/invites")
async def send_game_invite(
    body: GameInviteRequest,
    request: Request,
    identity=Depends(signed_in_identity),
):
    try:
        if body.game_type == "bluff":
            room = await request.app.state.manager.get_for_user(
                body.room_code,
                identity.user_id,
            )
            if room.status == "finished":
                raise ValueError("This Bluff room has already finished.")
        elif body.game_type == "teen_patti":
            service = request.app.state.teen_patti_manager
            room, player = await service.get_for_user(
                body.room_code,
                identity.user_id,
            )
            if player is None and identity.user_id not in room.spectators:
                raise PermissionError("You must be at the Teen Patti table to invite friends.")
            if room.status == "finished":
                raise ValueError("This Teen Patti match has already finished.")
        elif body.game_type == "seep":
            service = request.app.state.seep_manager
            room, _ = await service.get_for_user(
                body.room_code,
                identity.user_id,
            )
            if room.status == "finished":
                raise ValueError("This Seep match has already finished.")
        else:
            service = request.app.state.drawing_manager
            room, _ = await service.get_for_user(
                body.room_code,
                identity.user_id,
            )
            if room.status == "finished":
                raise ValueError("This Drawing & Guess match has already finished.")
        return {
            "sent": True,
            **request.app.state.auth.send_game_invite(
                identity.user_id,
                body.recipient_id,
                body.game_type,
                body.room_code,
            ),
        }
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/invites/{invite_id}/respond")
def respond_game_invite(
    invite_id: str,
    body: RespondRequest,
    request: Request,
    identity=Depends(signed_in_identity),
):
    try:
        return request.app.state.auth.respond_game_invite(
            identity.user_id,
            invite_id,
            body.accept,
        )
    except (KeyError, PermissionError, ValueError) as error:
        raise fail(error) from error
