import time

from fastapi import APIRouter, Depends, Request

from .auth_routes import current_identity
from .routes import fail
from .schemas import (
    DialogueRequest,
    EmoteRequest,
    NameRequest,
    TeenPattiActionRequest,
    TeenPattiStartRequest,
)

router = APIRouter(prefix="/teen-patti/rooms", tags=["teen-patti"])

@router.post("/matchmaking/quick")
async def quick_match(
    request: Request,
    identity=Depends(current_identity),
    body: TeenPattiStartRequest | None = None,
):
    try:
        profile = request.app.state.auth.profile_for_identity(identity) or {}
        room, player = await manager(request).quick_match(
            identity.user_id,
            profile.get("display_name", "Player"),
            profile,
            body.hands if body else 5,
        )
        return {
            "game_id": room.id,
            "player_id": player.id,
            "player_name": player.name,
            "matchmaking": True,
        }
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error

def manager(request):
    return request.app.state.teen_patti_manager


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
        player = await manager(request).join(
            gid,
            identity.user_id,
            body.player_name,
            profile,
        )
        return {
            "game_id": gid.upper(),
            "player_id": player.id,
            "player_name": player.name,
        }
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.get("/{gid}")
async def room(
    gid: str,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        service = manager(request)
        game_room, _ = await service.get_for_user(gid, identity.user_id)
        return await service.public_room(game_room, identity.user_id)
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/start")
async def start(
    gid: str,
    request: Request,
    identity=Depends(current_identity),
    body: TeenPattiStartRequest | None = None,
):
    try:
        game_room = await manager(request).start(
            gid,
            identity.user_id,
            body.hands if body else 5,
        )
        return {"game_id": game_room.id, "status": game_room.status}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/next-hand")
async def next_hand(
    gid: str,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        game_room = await manager(request).next_hand(gid, identity.user_id)
        return {"game_id": game_room.id, "status": game_room.status}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/rematch")
async def rematch(
    gid: str,
    request: Request,
    identity=Depends(current_identity),
    body: TeenPattiStartRequest | None = None,
):
    try:
        game_room = await manager(request).rematch(
            gid,
            identity.user_id,
            body.hands if body else 5,
        )
        return {"game_id": game_room.id, "status": game_room.status}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/spectate")
async def spectate(
    gid: str,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        profile = request.app.state.auth.profile_for_identity(identity) or {}
        game_room = await manager(request).spectate(
            gid,
            identity.user_id,
            profile,
        )
        return {"game_id": game_room.id, "status": game_room.status}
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


@router.get("/{gid}/state")
async def state(
    gid: str,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        service = manager(request)
        game_room, _ = await service.get_for_user(gid, identity.user_id)
        return await service.public_state(game_room, identity.user_id)
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/action")
async def action(
    gid: str,
    body: TeenPattiActionRequest,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        room = await manager(request).act(gid, identity.user_id, body.action)
        return {"game_id": room.id, "status": room.status}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/emote")
async def emote(
    gid: str,
    body: EmoteRequest,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        service = manager(request)
        room, player = await service.get_for_user(gid, identity.user_id)
        if room.status != "playing":
            raise RuntimeError("Reactions are available during a game.")
        profile = room.spectators.get(identity.user_id, {})
        event = {
            "player_id": player.id if player else f"spectator:{identity.user_id}",
            "player_name": player.name if player else profile.get("display_name", "Spectator"),
            "emote": body.emote,
            "created_at": time.time(),
        }
        await service.store.publish_emote(service._key(room.id), event)
        return {"sent": True}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/dialogue")
async def dialogue(
    gid: str,
    body: DialogueRequest,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        service = manager(request)
        room, player = await service.get_for_user(gid, identity.user_id)
        if room.status != "playing":
            raise RuntimeError("Table talk is available during a game.")
        profile = room.spectators.get(identity.user_id, {})
        event = {
            "player_id": player.id if player else f"spectator:{identity.user_id}",
            "player_name": player.name if player else profile.get("display_name", "Spectator"),
            "kind": "dialogue" if body.dialogue is not None else "custom",
            **(
                {"dialogue": body.dialogue}
                if body.dialogue is not None
                else {"custom_text": body.custom_text}
            ),
            "created_at": time.time(),
        }
        await service.store.publish_emote(service._key(room.id), event)
        return {"sent": True}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error
