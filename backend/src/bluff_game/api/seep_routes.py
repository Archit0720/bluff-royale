import time

from fastapi import APIRouter, Body, Depends, Request

from .auth_routes import current_identity
from .routes import fail
from .schemas import (
    DialogueRequest,
    EmoteRequest,
    NameRequest,
    SeepActionRequest,
    SeepBidRequest,
    SeepChatRequest,
    SeepNextDealRequest,
    SeepQuickMatchRequest,
    SeepStartRequest,
)

router = APIRouter(prefix="/seep/rooms", tags=["seep"])


def manager(request):
    return request.app.state.seep_manager


@router.post("/matchmaking/quick")
async def quick_match(
    request: Request,
    body: SeepQuickMatchRequest = Body(default=SeepQuickMatchRequest()),
    identity=Depends(current_identity),
):
    try:
        profile = request.app.state.auth.profile_for_identity(identity) or {}
        room, player = await manager(request).quick_match(
            identity.user_id,
            profile.get("display_name", "Player"),
            profile,
            body.mode,
        )
        return {
            "game_id": room.id,
            "player_id": player.id,
            "player_name": player.name,
            "matchmaking": True,
            "mode": room.matchmaking_mode,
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
        return {"game_id": room.id, "player_id": player.id, "player_name": player.name}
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
        return {"game_id": room.id, "player_id": player.id, "player_name": player.name}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.get("/{gid}")
async def get_room(gid: str, request: Request, identity=Depends(current_identity)):
    try:
        service = manager(request)
        room = await service.get(gid)
        return await service.public_room(room, identity.user_id)
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/start")
async def start_room(
    gid: str,
    body: SeepStartRequest,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        room = await manager(request).start(gid, identity.user_id, body.mode)
        return {"game_id": room.id, "status": room.status, "mode": room.mode}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.get("/{gid}/state")
async def get_state(gid: str, request: Request, identity=Depends(current_identity)):
    try:
        return await manager(request).public_state(gid, identity.user_id)
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/bid")
async def bid(
    gid: str,
    body: SeepBidRequest,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        room = await manager(request).bid(gid, identity.user_id, body.bid_value)
        return {"game_id": room.id, "status": room.status}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/action")
async def action(
    gid: str,
    body: SeepActionRequest,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        room = await manager(request).act(
            gid,
            identity.user_id,
            body.action,
            body.card,
            body.floor_ids,
            body.house_value,
        )
        return {"game_id": room.id, "status": room.status}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/next-deal")
async def next_deal(
    gid: str,
    request: Request,
    body: SeepNextDealRequest = Body(default=SeepNextDealRequest()),
    identity=Depends(current_identity),
):
    try:
        room = await manager(request).next_deal(
            gid,
            identity.user_id,
            body.dealer_player_id,
        )
        return {"game_id": room.id, "status": room.status}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/rematch")
async def rematch(gid: str, request: Request, identity=Depends(current_identity)):
    try:
        room = await manager(request).rematch(gid, identity.user_id)
        return {"game_id": room.id, "status": room.status}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/spectate")
async def spectate(gid: str, request: Request, identity=Depends(current_identity)):
    try:
        profile = request.app.state.auth.profile_for_identity(identity) or {}
        room = await manager(request).spectate(gid, identity.user_id, profile)
        return {"game_id": room.id, "status": room.status, "spectating": True}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/spectate/leave")
async def leave_spectating(gid: str, request: Request, identity=Depends(current_identity)):
    try:
        await manager(request).remove_spectator(gid, identity.user_id)
        return {"left": True}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error


@router.post("/{gid}/chat")
async def chat(
    gid: str,
    body: SeepChatRequest,
    request: Request,
    identity=Depends(current_identity),
):
    try:
        return await manager(request).chat(gid, identity.user_id, body.text)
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
        room, player = await service.get_for_room_user(gid, identity.user_id)
        if room.status in ("finished", "waiting"):
            raise RuntimeError("Reactions are available while a Seep match is in progress.")
        profile = room.spectators.get(identity.user_id, {})
        await service.store.publish_emote(
            service._key(room.id),
            {
                "player_id": player.id if player else f"spectator:{identity.user_id}",
                "player_name": player.name if player else profile.get("display_name", "Spectator"),
                "emote": body.emote,
                "created_at": time.time(),
            },
        )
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
        room, player = await service.get_for_room_user(gid, identity.user_id)
        if room.status in ("finished", "waiting"):
            raise RuntimeError("Table talk is available while a Seep match is in progress.")
        profile = room.spectators.get(identity.user_id, {})
        await service.store.publish_emote(
            service._key(room.id),
            {
                "player_id": player.id if player else f"spectator:{identity.user_id}",
                "player_name": player.name if player else profile.get("display_name", "Spectator"),
                "kind": "dialogue" if body.dialogue is not None else "custom",
                **(
                    {"dialogue": body.dialogue}
                    if body.dialogue is not None
                    else {"custom_text": body.custom_text}
                ),
                "created_at": time.time(),
            },
        )
        return {"sent": True}
    except (KeyError, PermissionError, ValueError, RuntimeError) as error:
        raise fail(error) from error