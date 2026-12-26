from fastapi import APIRouter, Depends, HTTPException, Request

from .schemas import AnnouncementRequest

from ..config import ANALYTICS_ADMIN_EMAIL
from .auth_routes import _require_same_origin, current_identity, signed_in_identity

router = APIRouter(prefix="/analytics", tags=["analytics"])


def require_admin(request: Request, identity):
    email = request.app.state.auth.email_for_user(identity.user_id)
    if not email or email.casefold() != ANALYTICS_ADMIN_EMAIL:
        raise HTTPException(status_code=403, detail="Admin access is restricted.")


@router.post("/visit")
def record_visit(request: Request):
    _require_same_origin(request)
    request.app.state.history.record_metric("visit")
    return {"recorded": True}


@router.get("/summary")
def summary(
    request: Request,
    identity=Depends(current_identity),
):
    email = request.app.state.auth.email_for_user(identity.user_id)
    if not email or email.casefold() != ANALYTICS_ADMIN_EMAIL:
        raise HTTPException(status_code=403, detail="Analytics access is restricted.")
    return request.app.state.history.analytics_summary()


@router.get("/logs")
def logs(
    request: Request,
    period: str = "today",
    identity=Depends(current_identity),
):
    require_admin(request, identity)
    if period not in {"today", "week", "month", "year"}:
        period = "today"
    return request.app.state.auth.admin_logs(period)


@router.get("/announcements")
def announcements(request: Request, identity=Depends(signed_in_identity)):
    return request.app.state.auth.announcements_for_user(identity.user_id)


@router.post("/announcements/read")
def read_announcements(request: Request, identity=Depends(signed_in_identity)):
    return request.app.state.auth.mark_announcements_read(identity.user_id)


@router.post("/announcements")
def create_announcement(
    body: AnnouncementRequest,
    request: Request,
    identity=Depends(current_identity),
):
    require_admin(request, identity)
    try:
        return request.app.state.auth.create_announcement(
            body.title,
            body.message,
            body.pinned,
        )
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error
