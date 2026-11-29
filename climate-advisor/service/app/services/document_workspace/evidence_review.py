"""Locally ground and group source-reader findings for the application."""

from __future__ import annotations

import re
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel, Field, StrictFloat, StrictInt

# A number, a date and a configured choice are either stated by the source or absent.
TYPED_ANSWERS = frozenset({"number", "date", "choice"})


class SourceFinding(BaseModel):
    key: str
    section: StrictInt = Field(ge=0)
    quote: str = Field(min_length=1, max_length=2000)
    applies_to: Literal["applicant", "shared_with_applicant", "other_or_unknown"]
    support: Literal["full", "partial"]
    value: str | StrictInt | StrictFloat


class SourceFindings(BaseModel):
    findings: list[SourceFinding]


def locate_quote(text, quote):
    quote = quote.strip()
    if not quote:
        return None
    if quote in text:
        return quote
    match = re.search(r"\s+".join(map(re.escape, quote.split())), text)
    return match.group(0) if match else None


@dataclass
class QuotedFinding:
    key: str
    support: str
    value: str | int | float
    citation: dict


def proposes_declared_type(finding: QuotedFinding, definition: dict) -> bool:
    """Keep partial prose away from fields that accept only a typed value.

    Partial evidence carries an English description, never a number in the
    field's unit, a date or one of its configured choices. Such a row cannot be
    accepted as the answer, so only full evidence is reported for typed fields.
    """
    return (
        finding.support == "full"
        or definition.get("answer_type") not in TYPED_ANSWERS
    )


def citation_order(citation: dict) -> tuple:
    """Order page and Markdown citations consistently across reads."""
    return (
        citation.get("page_number") or 0,
        citation.get("source_anchor") or "",
        citation["quote"],
        citation["source_label"],
    )


def group_findings(findings: Iterable[QuotedFinding]) -> dict:
    """Group locally grounded values and retain each distinct source location."""
    result = {}
    for item in findings:
        citations = result.setdefault(item.key, {}).setdefault(
            (item.support, item.value), []
        )
        if item.citation not in citations:
            citations.append(item.citation)
    for values in result.values():
        for citations in values.values():
            citations.sort(key=citation_order)
    return result
