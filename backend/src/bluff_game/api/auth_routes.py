from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field, field_validator

from ..auth import AuthenticationError
from ..avatars import FREE_AVATARS
from ..config import (
    ALLOWED_ORIGINS,
    APP_ENV,
    SESSION_COOKIE_NAME,
)

router = APIRouter(prefix="/auth", tags=["authentication"])


class GoogleCredential(BaseModel):
    model_config = ConfigDict(extra="forbid")

    credential: str = Field(min_length=1, max_length=10000)
    nonce: str = Field(min_length=1, max_length=256)


class UsernameSetup(BaseModel):
    model_config = ConfigDict(extra="forbid")
    username: str = Field(min_length=3, max_length=24)

    @field_validator("username")
    @classmethod
    def normalize_username(cls, value):
        normalized = "".join(ch for ch in value.strip() if ch.isalnum())
        if not 3 <= len(normalized) <= 24:
            raise ValueError("Username must be 3 to 24 characters.")
        return normalized


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    display_name: str = Field(min_length=1, max_length=120)
    status: str = Field(default="", max_length=80)
    city: str = Field(default="", max_length=80)
    avatar_id: str | None = None

    @field_validator("display_name")
    @classmethod
    def normalize_display_name(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Display name cannot be blank.")
        return value

    @field_validator("status")
    @classmethod
    def normalize_status(cls, value):
        return value.strip()

    @field_validator("city")
    @classmethod
    def normalize_city(cls, value):
        return value.strip()

    @field_validator("avatar_id")
    @classmethod
    def validate_avatar(cls, value):
        if value is not None and value not in FREE_AVATARS:
            raise ValueError("Choose one of the available free avatars.")
        return value


def _require_same_origin(request: Request):
    if request.headers.get("origin") not in ALLOWED_ORIGINS:
        raise HTTPException(status_code=403, detail="Request origin is not allowed.")


def current_identity(request: Request):
    if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
        _require_same_origin(request)
    identity = request.app.state.auth.identity_for_token(
        request.cookies.get(SESSION_COOKIE_NAME)
    )
    if identity is None:
        raise HTTPException(status_code=401, detail="Sign-in is required.")
    return identity


def signed_in_identity(request: Request):
    identity = current_identity(request)
    if identity.is_guest:
        raise HTTPException(
            status_code=403,
            detail="Sign in to access profiles, match history, and friends.",
        )
    return identity


@router.get("/nonce")
def nonce(request: Request):
    return {"nonce": request.app.state.auth.create_nonce()}


@router.post("/guest")
def create_guest(request: Request, response: Response):
    _require_same_origin(request)
    token, identity = request.app.state.auth.create_guest_session()
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=request.app.state.auth.session_ttl_seconds,
        httponly=True,
        secure=APP_ENV == "production",
        samesite="none" if APP_ENV == "production" else "lax",
        path="/",
    )
    return {
        "authenticated": True,
        "guest": True,
        "display_name": identity.display_name,
        "picture": None,
    }


@router.post("/google")
def google_login(
    body: GoogleCredential,
    request: Request,
    response: Response,
):
    _require_same_origin(request)
    if APP_ENV == "production" and request.url.scheme != "https":
        raise HTTPException(
            status_code=400,
            detail="Google credentials must be submitted over HTTPS.",
        )
    try:
        token, _ = request.app.state.auth.login(body.credential, body.nonce)
    except AuthenticationError as error:
        raise HTTPException(status_code=401, detail=str(error)) from error
    except RuntimeError as error:
        raise HTTPException(status_code=503, detail=str(error)) from error

    request.app.state.auth.revoke(
        request.cookies.get(SESSION_COOKIE_NAME)
    )
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=request.app.state.auth.session_ttl_seconds,
        httponly=True,
        secure=APP_ENV == "production",
        samesite="none" if APP_ENV == "production" else "lax",
        path="/",
    )
    return {"authenticated": True}


@router.get("/me")
def me(request: Request, identity=Depends(current_identity)):
    if identity.is_guest:
        return {
            "authenticated": True,
            "guest": True,
            "display_name": identity.display_name,
            "picture": None,
        }
    profile = request.app.state.auth.profile(identity.user_id)
    if profile is None:
        raise HTTPException(status_code=401, detail="App session is no longer valid.")
    return {"authenticated": True, **profile}


@router.get("/me/matches")
def my_matches(
    request: Request,
    identity=Depends(signed_in_identity),
):
    return request.app.state.history.by_user(identity.user_id)


@router.get("/me/profile")
def my_profile(request: Request, identity=Depends(signed_in_identity)):
    profile = request.app.state.auth.account_profile(identity.user_id)
    if profile is None:
        raise HTTPException(status_code=401, detail="App session is no longer valid.")
    return profile


@router.patch("/me/profile")
def update_my_profile(
    body: ProfileUpdate,
    request: Request,
    identity=Depends(signed_in_identity),
):
    profile = request.app.state.auth.update_profile(
        identity.user_id,
        body.display_name,
        body.status,
        body.city,
        body.avatar_id,
        update_avatar="avatar_id" in body.model_fields_set,
    )
    if profile is None:
        raise HTTPException(status_code=401, detail="App session is no longer valid.")
    return profile


@router.post("/me/username")
def setup_username(body: UsernameSetup, request: Request, identity=Depends(signed_in_identity)):
    try:
        profile = request.app.state.auth.set_username(identity.user_id, body.username)
        if profile is None:
            raise HTTPException(status_code=401, detail="App session is no longer valid.")
        return profile
    except ValueError as error:
        raise HTTPException(status_code=409, detail=str(error)) from error


@router.post("/logout")
def logout(request: Request, response: Response):
    _require_same_origin(request)
    request.app.state.auth.revoke(request.cookies.get(SESSION_COOKIE_NAME))
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        secure=APP_ENV == "production",
        httponly=True,
        samesite="none" if APP_ENV == "production" else "lax",
        path="/",
    )
    return {"authenticated": False}
