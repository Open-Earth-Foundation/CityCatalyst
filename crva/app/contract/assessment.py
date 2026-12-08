"""Assessment contract: the CRVA itself, as listed on the hub."""

from datetime import datetime
from typing import Literal

from pydantic import Field

from app.contract.base import ApiModel

Mode = Literal["clima", "manual"]
CrvaStatus = Literal["draft", "generated", "submitted"]
# The prototype's 19 steps, in order (Review and Dashboard are not steps).
Step = Literal[
    "a1",
    "a21",
    "a22",
    "a23",
    "a24",
    "a25",
    "b11",
    "b12",
    "b21",
    "b22",
    "c11",
    "c12",
    "c13",
    "c21",
    "c22",
    "c23",
    "d1",
    "e1",
    "e2",
]


class Crva(ApiModel):
    """One assessment of one city."""

    id: str
    city_id: str
    title: str
    status: CrvaStatus
    mode: Mode
    ai_consent: bool
    part_progress: dict[str, int] = Field(
        description="Percent done per part letter A to E."
    )
    resume_step: Step | None
    created_at: datetime


class CrvaCreate(ApiModel):
    """Body of POST /crva. The X-City-Id header wins over `cityId`."""

    city_id: str
    title: str = Field(min_length=1)
    mode: Mode
    ai_consent: bool


class CrvaPatch(ApiModel):
    """Body of PATCH /crva/{id}: only the fields sent change."""

    title: str | None = Field(default=None, min_length=1)
    resume_step: Step | None = None
