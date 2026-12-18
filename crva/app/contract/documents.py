"""Documents contract: uploaded files, their details and quick checks."""

from typing import Annotated, Literal

from pydantic import ConfigDict, Field

from app.contract import examples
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
    covers: list[Annotated[int, Field(ge=1, le=13)]] = Field(
        default=[],
        description="Essential sources the document covers, by number n (1-13) as in GET /crva/taxonomy.",
    )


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
    model_config = ConfigDict(json_schema_extra={"examples": [examples.DOCUMENT]})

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

    model_config = ConfigDict(
        json_schema_extra={"examples": [examples.UPLOAD_ACCEPTED]}
    )

    document: Document
    source: SourceRef
    jobs: list[JobAccepted]
