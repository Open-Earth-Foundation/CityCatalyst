from datetime import datetime
from typing import Annotated, Any, Literal, Optional
from uuid import UUID
from pydantic import BaseModel, Field, FiniteFloat, StringConstraints


class ScreenPreview(BaseModel):
    """A destination descriptor. The client resolves it against its own routes."""

    kind: Literal["screen_preview"] = "screen_preview"
    screen: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=200)
    city_id: UUID | None = None
    inventory_id: UUID | None = None
    link_id: UUID | None = None


class ThreadCreateResponse(BaseModel):
    thread_id: UUID
    inventory_id: Optional[str] = None
    context: Optional[Any] = None


ChartText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]


class ChartValue(BaseModel):
    """One named numeric observation, including negative values and zero."""

    label: ChartText
    value: FiniteFloat


class NumericChart(BaseModel):
    """Values in a common unit, plotted against one shared axis in either chat."""

    unit: ChartText
    source: ChartText
    values: list[ChartValue] = Field(min_length=1, max_length=40)


class ThreadNumericVisual(BaseModel):
    title: str
    chart: NumericChart


class ThreadMessageVisual(BaseModel):
    title: str
    html: str


class ThreadMessageResponse(BaseModel):
    message_id: UUID
    role: str
    text: str
    created_at: datetime
    # Successful interactive tool results stored with this message.
    visuals: list[ThreadMessageVisual | ThreadNumericVisual] = []
    choices: list[str] | None = None
    allow_multiple: bool = False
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

