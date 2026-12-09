"""Source coverage contract: the 13 essential sources and requests for them."""

from typing import Literal

from pydantic import ConfigDict, Field

from app.contract import examples
from app.contract.base import ApiModel

CoverageStatus = Literal[
    "provided", "covered", "limited", "notFound", "requested", "pending"
]


class CoverageRow(ApiModel):
    """One essential source and whether the uploaded documents cover it."""

    n: int
    name: str
    usual_names: list[str]
    helper: str
    status: CoverageStatus
    matched_docs: list[str]
    not_found_in: list[str]


class SourceCoverage(ApiModel):
    """The checklist, its count and the state of the validation run."""

    model_config = ConfigDict(
        json_schema_extra={"examples": [examples.SOURCE_COVERAGE]}
    )

    rows: list[CoverageRow]
    covered: int
    total: int
    validation: Literal["idle", "running", "completed"]


class ValidationAccepted(ApiModel):
    """Body of the 202 returned when validation starts."""

    status: Literal["running"]


class SourceRequest(ApiModel):
    """A request to someone for an essential source (no email is sent)."""

    core_source: int = Field(ge=1, le=13)
    to_name: str
    to_email: str
    message: str
