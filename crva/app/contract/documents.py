"""Documents contract: uploaded files, their details and quick checks."""

from typing import Literal

from app.contract.base import ApiModel
from app.contract.shared import AdapterRef, SourceRef

RunStatus = Literal["queued", "running", "completed", "failed"]


class DocumentDetails(ApiModel):
    """What the city says about a document. Every field is optional."""

    title: str | None = None
    publisher: str | None = None
    year: int | None = None
    area: str | None = None
    language: str | None = None
    licence: str | None = None
    covers: list[str] = []


class DocumentCheck(ApiModel):
    """A quick check on one detail; missing details are not checked."""

    kind: Literal["year", "area", "licence"]
    ok: bool
    message: str


class RunSummary(ApiModel):
    run_id: str
    status: RunStatus
    error: str | None


class Document(ApiModel):
    document_id: str
    version: int
    file: str
    details: DocumentDetails
    checks: list[DocumentCheck]
    latest_run: RunSummary | None


class JobAccepted(ApiModel):
    """One extraction job started by an upload."""

    run_id: str
    categories: list[str]
    adapter: AdapterRef
    status: Literal["queued"]


class UploadAccepted(ApiModel):
    """Body of the 202 returned by POST /crva/{id}/documents."""

    document: Document
    source: SourceRef
    jobs: list[JobAccepted]
