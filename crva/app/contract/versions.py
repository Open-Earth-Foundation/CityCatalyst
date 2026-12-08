"""Versions contract: what Generate freezes and Submit reports."""

from datetime import datetime

from pydantic import Field

from app.contract.assessment import Crva
from app.contract.base import ApiModel
from app.contract.steps import AdaptiveFactor, Answer, KeyRisk, LevelSet, TermsSave


class CrvaVersion(ApiModel):
    """One generated version of a CRVA, as listed in its history."""

    version: int = Field(ge=1, description="1 for the first Generate, then 2, 3 ...")
    created_at: datetime
    unconfirmed: list[str] = Field(
        description="Answer keys still `confirmed: false` when the version was generated."
    )
    submitted_at: datetime | None
    reference: str | None = Field(description="GCoM reference once submitted.")


class CrvaVersionBundle(CrvaVersion):
    """A version with the frozen inputs: later edits to the CRVA do not change it."""

    crva: Crva
    answers: dict[str, Answer]
    levels: dict[str, LevelSet]
    key_risks: list[KeyRisk]
    priority_risk_ids: list[str]
    adaptive_factors: list[AdaptiveFactor]
    terms: TermsSave


class Submission(ApiModel):
    """What POST /crva/{id}/submit returns: the version reported to GCoM."""

    version: int
    reference: str
    submitted_at: datetime
