"""The prototype's 19 steps and the shapes served per step."""

from typing import Any, Literal, get_args

from pydantic import ConfigDict, Field, model_validator

from app.contract import examples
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

    model_config = ConfigDict(json_schema_extra={"examples": [examples.SUGGESTIONS]})

    step: Step
    items: list[SuggestionItem]


class Answer(ApiModel):
    """The city's answer to one key, with where it came from and whether it is confirmed.

    `origin` is `aiDraft` (Clima drafted it), `city` (OEF city data filled it) or
    `user` (the city wrote it). A draft or city value stays unconfirmed until the
    user accepts or edits it. Generate accepts unconfirmed answers; Ready to Report needs the Core answers confirmed.
    """

    model_config = ConfigDict(json_schema_extra={"examples": [examples.ANSWER]})

    value: Any
    origin: Literal["aiDraft", "city", "user"]
    edited: bool
    confirmed: bool
    source_link: str | None = None

    @model_validator(mode="after")
    def _written_or_edited_is_confirmed(self) -> "Answer":
        if (self.origin == "user" or self.edited) and not self.confirmed:
            raise ValueError("An answer the user wrote or edited is confirmed")
        return self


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
    """One hazard met with the sectors and groups it affects (E1).

    A risk has exactly one hazard: two hazards on the same sector or group are
    two key risks.

    The client chooses `id` (a slug unique in the CRVA; a key risk Clima proposes
    comes with one). E1 and E2 answer and level keys use it: `e1.{id}.today`.
    """

    model_config = ConfigDict(json_schema_extra={"examples": [examples.KEY_RISK]})

    id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    hazard_id: str = Field(min_length=1, description="Taxonomy hazard id.")
    sector_ids: list[str] = Field(
        default=[], description="Taxonomy sub-sector ids (A2.4)."
    )
    group_ids: list[str] = Field(
        default=[], description="Taxonomy groupOptions ids (A2.5)."
    )
    basis_cells: list[str] = Field(
        default=[],
        description="The C1/C2 impact level keys the risk is based on, for example "
        "c11.extreme_heat.older_people.impact.",
    )
    expert_note: str | None = Field(
        default=None, description="Knowledge or expert judgement behind the risk."
    )
    cascading: bool = False
    linked_risk_ids: list[str] = Field(
        default=[],
        description="Key risks this one can trigger, when cascading. The text is "
        "the answer e1.{id}.cascading_description.",
    )

    @model_validator(mode="after")
    def _affects_something(self) -> "KeyRisk":
        if not self.sector_ids and not self.group_ids:
            raise ValueError("A key risk affects at least one sector or group")
        if self.linked_risk_ids and not self.cascading:
            raise ValueError("linkedRiskIds needs cascading: true")
        return self


class AdaptiveFactor(ApiModel):
    """Something that helps the city adapt or makes it harder (D1).

    The client chooses `id` (a slug unique in the CRVA; a factor Clima proposes
    comes with one). Its level is `d1.{id}.strength`, its text `d1.{id}.description`.
    """

    id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    effect: Literal["helps", "holds"]
    category_id: str = Field(description="A taxonomy factorCategories id.")
    hazard_ids: list[str] = Field(
        default=[], description="Optional: the hazards this factor affects."
    )


class StepField(ApiModel):
    """One answer or level the city gives in a step, as a key pattern.

    `{hazard}`, `{group}`, `{subSector}`, `{scenario}`, `{area}`, `{keyRisk}` and
    `{factor}` stand for a taxonomy id or a saved list item id.
    """

    step: Step
    key: str
    kind: Literal["field", "list", "level"]
    label: str
    requirement: Literal["core", "supporting", "context"] | None = Field(
        default=None,
        description="Its level in the C40 CRVA Guideline Requirements. Null until the catalog follows that document.",
    )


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

    model_config = ConfigDict(json_schema_extra={"examples": [examples.TERM_MAPPING]})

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

    model_config = ConfigDict(
        json_schema_extra={"examples": [examples.TERMS_MAP_REQUEST]}
    )

    crva_id: str


class TermsSave(ApiModel):
    """Body of PUT /crva/{id}/terms: the mappings as the city left them."""

    mappings: list[TermMapping]
    confirmed: bool
