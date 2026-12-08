"""The prototype's 19 steps and the shapes served per step."""

from typing import Any, Literal, get_args

from pydantic import Field, model_validator

from app.contract.base import ApiModel
from app.contract.shared import Citation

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
STEPS: tuple[str, ...] = get_args(Step)


class SuggestionItem(ApiModel):
    """One draft: a field, one element of a list, or the evidence note beside a level."""

    key: str
    kind: Literal["field", "listItem", "evidence"]
    value: Any
    citation: Citation | None
    no_evidence: bool


class Suggestions(ApiModel):
    """Every draft for one step."""

    step: Step
    items: list[SuggestionItem]


class Answer(ApiModel):
    """The city's answer to one key: kept as drafted by Clima or edited by the user."""

    value: Any
    origin: Literal["aiDraft", "user"]
    edited: bool
    source_link: str | None = None


class LevelSet(ApiModel):
    """A level the city sets, or N/A with the reason."""

    value: str = Field(description="A taxonomy level id (including dont_know) or N/A.")
    na_reason: str | None = None
    reason: str | None = None
    confidence: Literal["low", "medium", "high"] | None = None

    @model_validator(mode="after")
    def _na_needs_reason(self) -> "LevelSet":
        if self.value == "N/A" and not self.na_reason:
            raise ValueError("naReason is required when value is N/A")
        return self


class KeyRisk(ApiModel):
    """One or more hazards met with a sector or group, with the expert's note.

    The client chooses `id` (a slug unique in the CRVA; a key risk Clima proposes
    comes with one). E1 and E2 answer and level keys use it: `e1.{id}.today`.
    """

    id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    hazard_ids: list[str] = Field(min_length=1)
    sector_or_group_id: str
    expert_note: str | None = None


class AdaptiveFactor(ApiModel):
    """Something that helps the city adapt or makes it harder (D1).

    The client chooses `id` (a slug unique in the CRVA; a factor Clima proposes
    comes with one). Its level is `d1.{id}.strength`, its text `d1.{id}.description`.
    """

    id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    effect: Literal["helps", "holds"]
    category_id: str = Field(description="A taxonomy factorCategories id.")


class StepField(ApiModel):
    """One answer or level the city gives in a step, as a key pattern.

    `{hazard}`, `{group}`, `{subSector}`, `{scenario}`, `{area}`, `{keyRisk}` and
    `{factor}` stand for a taxonomy id or a saved list item id.
    """

    step: Step
    key: str
    kind: Literal["field", "list", "level"]
    label: str


class SavedPriorityRisks(ApiModel):
    """The ordered ids of the saved priority risks (empty until saved)."""

    ids: list[str]


class PriorityRisks(SavedPriorityRisks):
    """The ordered ids of the priority risks (at least 5, no repeats)."""

    ids: list[str] = Field(min_length=5)


class TermLocation(ApiModel):
    """Where a term appears: an uploaded document, when known, and the page."""

    document_id: str | None
    page: int | None


class TermMapping(ApiModel):
    """A term found in the sources and the IPCC term it maps to."""

    term: str
    where: TermLocation
    ipcc_term: str | None
    kind: str
    status: Literal["ok", "choose"]
    choices: list[str] | None = Field(
        default=None, description="IPCC term ids to pick from when status is choose."
    )


class TermsMapRequest(ApiModel):
    """Body of POST /terms/map."""

    crva_id: str


class TermsSave(ApiModel):
    """Body of PUT /crva/{id}/terms: the mappings as the city left them."""

    mappings: list[TermMapping]
    confirmed: bool
