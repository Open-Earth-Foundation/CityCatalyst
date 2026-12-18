"""Shapes shared by several contract areas."""

from typing import Literal

from app.contract.base import ApiModel


class Citation(ApiModel):
    """Where a value comes from: an uploaded page, a provided source or the city's own answer."""

    kind: Literal["document", "provided", "answer"]
    document_id: str | None = None
    document_version: int | None = None
    evidence_id: str | None = None
    page: int | None = None
    page_end: int | None = None
    quote: str | None = None
    label: str


class SourceRef(ApiModel):
    """The document version an extraction read."""

    document_id: str
    version: int


class AdapterRef(ApiModel):
    """The extraction adapter that produced a result."""

    id: str
    version: str
