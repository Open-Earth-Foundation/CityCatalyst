"""Extraction contract: run progress and the checked result (PR #3504 shape)."""

from typing import Any, Literal

from pydantic import ConfigDict, Field

from app.contract import examples
from app.contract.base import ApiModel
from app.contract.documents import RunStatus
from app.contract.shared import AdapterRef, SourceRef


class Counts(ApiModel):
    candidates: int
    verified: int
    needs_review: int


class RunCoverage(ApiModel):
    """Coverage summary on a completed run."""

    requested_scope: str
    document_pages: int
    model_reported_reviewed: int
    pages_with_verified_evidence: int


class ExtractionRun(ApiModel):
    """Progress of one extraction run; counts and coverage fill in once completed."""

    model_config = ConfigDict(json_schema_extra={"examples": [examples.EXTRACTION_RUN]})

    run_id: str
    source: SourceRef
    adapter: AdapterRef
    status: RunStatus
    error: str | None
    result_ref: str | None
    review_required: bool
    counts: Counts | None
    coverage: RunCoverage | None


class Printed(ApiModel):
    value: Any


class ClaimEvidence(ApiModel):
    value: str


class Verification(ApiModel):
    status: Literal["verified", "needs_review"]
    issue: str | None = None


class Observation(ApiModel):
    observation_id: str
    field_id: str
    printed: Printed
    claim_evidence: ClaimEvidence
    verification: Verification
    normalized: Any | None = None


class Evidence(ApiModel):
    id: str
    page: int
    printed_page_label: str | None = None
    quote: str


FieldState = Literal["found", "not_found_in_scope", "ambiguous", "not_searched"]


class FieldCoverage(ApiModel):
    """Whether the run found one expected field (PR #3504 field coverage states)."""

    field_id: str
    state: FieldState


class Coverage(ApiModel):
    requested_scope: str
    document_pages: int
    pages_read: list[int]
    fields: list[FieldCoverage] = Field(
        description="One row per expected field: `not_found_in_scope` (looked in the pages searched, found nothing; the value may be elsewhere in the PDF) is not `not_searched` (not checked)."
    )
    state: str


class Issue(ApiModel):
    id: str
    code: str
    observation_id: str | None
    field_id: str
    page: int | None
    quote: str | None


class Lineage(ApiModel):
    ocr_model: str
    extraction_model: str


class ExtractionResult(ApiModel):
    """The checked extraction result for one run."""

    model_config = ConfigDict(
        json_schema_extra={"examples": [examples.EXTRACTION_RESULT]}
    )

    contract_version: Literal["1"]
    run_id: str
    source: SourceRef
    adapter: AdapterRef
    observations: list[Observation]
    evidence: list[Evidence]
    coverage: Coverage
    issues: list[Issue]
    quality_status: str
    lineage: Lineage
