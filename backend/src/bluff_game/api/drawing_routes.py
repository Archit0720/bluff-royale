from fastapi import APIRouter, Depends, Request

from .auth_routes import current_identity
from .routes import fail
from .schemas import (
    DrawingChatRequest,
    DrawingGuessRequest,
    DrawingRatingRequest,
    DrawingStrokeRequest,
    DrawingWordChoiceRequest,
    NameRequest,
)

router = APIRouter(prefix="/drawing-guess/rooms", tags=["drawing-guess"])


def manager(request):
    return request.app.state.drawing_manager


@router.post("/matchmaking/quick")
async def quick_match(request: Request, identity=Depends(current_identity)):
    try:
        profile = request.app.state.auth.profile_for_identity(identity) or {}
        room, player = await manager(request).quick_match(
            identity.user_id,
            profile.get("display_name", "Player"),
            profile,
        )
        return {
            "game_id": room.id,
            "player_id": player.id,
            "player_name": player.name,
            "matchmaking": True,
        }
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/leave")
async def leave_lobby(gid: str, request: Request, identity=Depends(current_identity)):
    try:
        return await manager(request).leave_lobby(gid, identity.user_id)
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("")
async def create_room(
    body: NameRequest,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        profile = request.app.state.auth.profile_for_identity(identity) or {}
        room, player = await manager(request).create(
            identity.user_id,
            body.player_name,
            profile,
        )
        return {
            "game_id": room.id,
            "player_id": player.id,
            "player_name": player.name,
            "status": room.status,
        }
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/join")
async def join_room(
    gid: str,
    body: NameRequest,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        profile = request.app.state.auth.profile_for_identity(identity) or {}
        room, player = await manager(request).join(
            gid,
            identity.user_id,
            body.player_name,
            profile,
        )
        return {
            "game_id": room.id,
            "player_id": player.id,
            "player_name": player.name,
            "status": room.status,
        }
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/spectate")
async def spectate_room(
    gid: str,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        profile = request.app.state.auth.profile_for_identity(identity) or {}
        room = await manager(request).spectate(
            gid,
            identity.user_id,
            profile,
        )
        return {"game_id": room.id, "status": room.status, "spectating": True}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/spectate/leave")
async def leave_spectating(
    gid: str,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        await manager(request).remove_spectator(gid, identity.user_id)
        return {"left": True}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.get("/{gid}")
async def get_room(
    gid: str,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        service = manager(request)
        room = await service.get(gid)
        return await service.public_room(room, identity.user_id)
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/start")
async def start_room(
    gid: str,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        room = await manager(request).start(gid, identity.user_id)
        return {"game_id": room.id, "status": room.status}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.get("/{gid}/state")
async def get_state(
    gid: str,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        return await manager(request).state(gid, identity.user_id)
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/choose-word")
async def choose_word(
    gid: str,
    body: DrawingWordChoiceRequest,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        await manager(request).choose_word(
            gid,
            identity.user_id,
            body.word,
        )
        return {"chosen": True}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/stroke")
async def add_stroke(
    gid: str,
    body: DrawingStrokeRequest,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        stroke = {
            "points": [point.model_dump() for point in body.points],
            "color": body.color,
            "width": body.width,
        }
        await manager(request).add_stroke(gid, identity.user_id, stroke)
        return {"saved": True}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/clear")
async def clear_canvas(
    gid: str,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        await manager(request).clear_canvas(gid, identity.user_id)
        return {"cleared": True}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/guess")
async def send_guess(
    gid: str,
    body: DrawingGuessRequest,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        correct = await manager(request).guess(
            gid,
            identity.user_id,
            body.guess,
        )
        return {"correct": correct}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/chat")
async def send_chat(
    gid: str,
    body: DrawingChatRequest,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        await manager(request).chat(gid, identity.user_id, body.text)
        return {"sent": True}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/rate")
async def rate_drawing(
    gid: str,
    body: DrawingRatingRequest,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        await manager(request).rate(
            gid,
            identity.user_id,
            body.rating,
        )
        return {"rated": True}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error
