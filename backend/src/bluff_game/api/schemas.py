from typing import Literal


def clean_chat_text(value: str, limit: int, allow_empty: bool = False) -> str:
    value = value.strip().replace("\r", " ").replace("\n", " ")
    value = "".join(ch for ch in value if ch.isprintable())
    value = " ".join(value.split())
    value = value[:limit]
    if not value and not allow_empty:
        raise ValueError("Enter a valid message.")
    return value

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from ..card import Rank
class StrictRequest(BaseModel):model_config=ConfigDict(extra='forbid')
class NameRequest(StrictRequest):player_name:str=Field(min_length=1,max_length=30)
class CreateRoomRequest(NameRequest):deck_count:int=Field(default=1,ge=1,le=3)
class ActionRequest(StrictRequest):pass
class TeenPattiActionRequest(ActionRequest):
    action: Literal[
        "see",
        "chaal",
        "double",
        "fold",
        "show",
        "accept_show",
        "decline_show",
    ]
class TeenPattiStartRequest(ActionRequest):
    hands: Literal[3, 5, 10] = 5


class SeepStartRequest(ActionRequest):
    mode: Literal["1v1", "2v2"]


class SeepQuickMatchRequest(ActionRequest):
    mode: Literal["1v1", "2v2"] = "2v2"


class SeepBidRequest(ActionRequest):
    bid_value: int = Field(ge=9, le=13)


class SeepActionRequest(ActionRequest):
    action: Literal["capture", "build", "break", "throw"]
    card: str = Field(min_length=2, max_length=3)
    floor_ids: list[str] = Field(default_factory=list, max_length=52)
    house_value: int | None = Field(default=None, ge=9, le=13)


class SeepNextDealRequest(ActionRequest):
    dealer_player_id: str | None = Field(default=None, min_length=1, max_length=64)


class SeepChatRequest(ActionRequest):
    text: str = Field(min_length=1, max_length=120)

    @field_validator("text")
    @classmethod
    def normalize_text(cls, value):
        return clean_chat_text(value, 120)


class DrawingGuessRequest(StrictRequest):
    guess: str = Field(min_length=1, max_length=100)

    @field_validator("guess")
    @classmethod
    def normalize_guess(cls, value):
        return clean_chat_text(value, 100)


class DrawingChatRequest(StrictRequest):
    text: str = Field(min_length=1, max_length=100)

    @field_validator("text")
    @classmethod
    def normalize_text(cls, value):
        return clean_chat_text(value, 100)


class DrawingWordChoiceRequest(StrictRequest):
    word: str = Field(min_length=1, max_length=80)

    @field_validator("word")
    @classmethod
    def normalize_word(cls, value):
        value = value.strip()
        if not value:
            raise ValueError("Choose one of the four words shown on your screen.")
        return value


class DrawingPoint(StrictRequest):
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)


class DrawingStrokeRequest(StrictRequest):
    points: list[DrawingPoint] = Field(min_length=2, max_length=180)
    color: str = Field(pattern=r"^#[0-9A-Fa-f]{6}$")
    width: int = Field(ge=1, le=24)


class DrawingRatingRequest(StrictRequest):
    rating: int = Field(ge=1, le=5)


class FriendCodeRequest(ActionRequest):
    friend_code: str = Field(min_length=12, max_length=12)

    @field_validator("friend_code")
    @classmethod
    def normalize_friend_code(cls, value):
        return value.strip().upper()


class GameInviteRequest(ActionRequest):
    recipient_id: str = Field(min_length=1, max_length=36)
    game_type: Literal["bluff", "teen_patti", "drawing_guess", "seep"]
    room_code: str = Field(min_length=5, max_length=12)

    @field_validator("room_code")
    @classmethod
    def normalize_room_code(cls, value):
        return value.strip().upper()


class RespondRequest(ActionRequest):
    accept: bool


class SeatRequest(ActionRequest):
    game_type: Literal["bluff", "teen_patti", "drawing_guess", "seep"]
    room_code: str = Field(min_length=5, max_length=12)
    player_id: str = Field(min_length=1, max_length=64)


class AnnouncementRequest(ActionRequest):
    title: str = Field(min_length=1, max_length=120)
    message: str = Field(min_length=1, max_length=1000)
    pinned: bool = False


class PlayerReportRequest(SeatRequest):
    reason: Literal["abusive_language", "cheating", "intentional_harm", "spam", "impersonation", "other"]
    details: str = Field(default="", max_length=300)

    @field_validator("details")
    @classmethod
    def normalize_details(cls, value):
        return clean_chat_text(value or "", 300, allow_empty=True)
class PlayRequest(ActionRequest):card_indices:list[int]=Field(min_length=1);claimed_rank:Rank|None=None
class EmoteRequest(StrictRequest):
    emote: Literal[
        "laugh", "wow", "clap", "heart", "bluff", "cool", "fire", "crown", "eyes", "sweat", "shrug"
    ]


class DialogueRequest(StrictRequest):
    dialogue: Literal[
        "arre_bhai",
        "kya_scene",
        "filmi_bluff",
        "chai_break",
        "seedha_bol",
        "wah_ustad",
        "dimaag_laga",
        "jugaad_pro",
        "balle_balle",
        "shabaash_sher",
        "rangey_haath",
        "kya_baat",
        "boss_move",
        "scene_set",
    ] | None = None
    custom_text: str | None = Field(default=None, min_length=1, max_length=120)

    @field_validator("custom_text")
    @classmethod
    def normalize_custom_text(cls, value):
        if value is None:
            return value
        return clean_chat_text(value, 120)

    @model_validator(mode="after")
    def require_one_message(self):
        if (self.dialogue is None) == (self.custom_text is None):
            raise ValueError("Choose one preset line or provide custom table talk.")
        return self
