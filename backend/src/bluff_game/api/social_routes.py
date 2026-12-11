from fastapi import APIRouter, Depends, Request

from .auth_routes import current_identity
from .routes import fail
from .schemas import FriendCodeRequest, GameInviteRequest, RespondRequest

router = APIRouter(prefix="/social", tags=["social"])


@router.get("/me")
def social_data(request: Request, identity=Depends(current_identity)):
    result = request.app.state.auth.social_data(identity.user_id)
    if result is None:
        raise fail(KeyError("Account not found."))
    return result


@router.post("/requests")
def send_friend_request(
    body: FriendCodeRequest,
    request: Request,
    identity=Depends(current_identity),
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
    identity=Depends(current_identity),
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
    identity=Depends(current_identity),
):
    try:
        return request.app.state.auth.remove_friend(identity.user_id, friend_id)
    except (KeyError, PermissionError, ValueError) as error:
        raise fail(error) from error


@router.get("/invites")
def game_invites(request: Request, identity=Depends(current_identity)):
    return request.app.state.auth.game_invites(identity.user_id)


@router.post("/invites")
async def send_game_invite(
    body: GameInviteRequest,
    request: Request,
    identity=Depends(current_identity),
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
    identity=Depends(current_identity),
):
    try:
        return request.app.state.auth.respond_game_invite(
            identity.user_id,
            invite_id,
            body.accept,
        )
    except (KeyError, PermissionError, ValueError) as error:
        raise fail(error) from error
