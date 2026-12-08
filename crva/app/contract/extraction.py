"""Extraction contract: run progress and the checked result (PR #3504 shape)."""

from typing import Any, Literal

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


class Coverage(ApiModel):
    requested_scope: str
    document_pages: int
    pages_read: list[int]
    missing_fields: list[str]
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
