from datetime import datetime
from typing import Any, Literal, Optional
from uuid import UUID
from pydantic import BaseModel, Field


class ScreenPreview(BaseModel):
    """A destination descriptor. The client resolves it against its own routes."""

    kind: Literal["screen_preview"] = "screen_preview"
    screen: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=200)
    city_id: UUID | None = None
    inventory_id: UUID | None = None


class ThreadCreateResponse(BaseModel):
    thread_id: UUID
    inventory_id: Optional[str] = None
    context: Optional[Any] = None


class ThreadMessageVisual(BaseModel):
    title: str
    html: str


class ThreadMessageResponse(BaseModel):
    message_id: UUID
    role: str
    text: str
    created_at: datetime
    # Successful interactive tool results stored with this message.
    visuals: list[ThreadMessageVisual] = []
    choices: list[str] | None = None
    screen_previews: list[ScreenPreview] = []


class ThreadMessagesResponse(BaseModel):
    thread_id: UUID
    messages: list[ThreadMessageResponse]


class ProblemDetails(BaseModel):
    type: str
    title: str
    status: int
    detail: str | None = None
    instance: str | None = None
    request_id: str | None = None

