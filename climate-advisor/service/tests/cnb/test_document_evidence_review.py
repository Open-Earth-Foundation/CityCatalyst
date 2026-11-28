"""Regression coverage for locally grounded answers and stable candidate identity."""

from types import SimpleNamespace
from uuid import uuid4

from app.config.settings import get_settings
from app.services.cnb.source_analysis import SourceBlock, SourcePage
from app.services.document_workspace.evidence_review import (
    QuotedFinding,
    group_findings,
)
from app.services.document_workspace.reader_contract import point_reader_contract
from app.services.document_workspace.setup_reading import (
    candidate_signature,
    compatible_candidates,
    ordered_point_definitions,
    source_text_fingerprint,
)


def finding(page, support="full"):
    quote = f"Source row {page}"
    return QuotedFinding(
        "cost",
        support,
        75,
        {"source_label": "Plan", "page_number": page, "quote": quote},
    )


def test_group_findings_preserves_support_and_distinct_locations():
    findings = [finding(8, "partial"), finding(6), finding(3), finding(2), finding(2)]
    grouped = group_findings(findings)
    assert grouped == group_findings(reversed(findings))
    assert [c["page_number"] for c in grouped["cost"][("full", 75)]] == [2, 3, 6]
    assert [c["page_number"] for c in grouped["cost"][("partial", 75)]] == [8]


def test_reader_cache_depends_on_effective_configuration_and_physical_text():
    settings = get_settings().model_copy(deep=True)
    models = settings.llm.models
    models.cnb_point_reader = models.cnb_source_reader.model_copy(deep=True)
    before = point_reader_contract(settings)
    models.cnb_source_reader.name = "unused-model"
    settings.llm.generation.prompt_budget.cnb_sources.max_concurrency += 1
    assert point_reader_contract(settings) == before
    settings.llm.generation.prompt_budget.cnb_sources.max_partition_tokens = 4000
    assert point_reader_contract(settings) != before
    h = source_text_fingerprint([SourcePage(1, "Town hall")])
    assert h != source_text_fingerprint([SourcePage(2, "Town hall")])
    assert h != source_text_fingerprint([SourcePage(1, "City hall")])
    assert h != source_text_fingerprint([SourceBlock("council/records", "Town hall")])


def test_duplicate_legacy_suggestion_cannot_replace_a_human_disposition():
    from app.services.document_workspace.requirements import fingerprint

    identity = {"upload_id": "example", "sha256": "x"}
    citations = [finding(8).citation, finding(2).citation]
    signature = candidate_signature(75, citations, identity, "full")
    accepted = SimpleNamespace(
        value=75,
        citations=citations,
        fingerprint=fingerprint([75, citations, identity, "full"]),
        status="accepted",
        candidate_id="earlier",
    )
    duplicate = SimpleNamespace(
        value=75,
        citations=list(reversed(citations)),
        fingerprint=signature,
        status="pending",
        candidate_id="later",
    )
    stored = {item.fingerprint: item for item in (duplicate, accepted)}
    assert compatible_candidates(stored, identity)[signature] is accepted


def test_old_point_rows_receive_pinned_section_context_and_stable_form_order():
    fields = [{"key": "z", "label": "Address"}, {"key": "a", "label": "Name"}]
    pin = {
        "id": str(uuid4()),
        "name": "Plan",
        "output_format": "markdown",
        "chapter_schema": [
            {
                "chapter_ref": "repair",
                "title": "Proposed repairs",
                "description": "Work the city will commission.",
                "required_fields": fields,
            }
        ],
    }
    points = [
        SimpleNamespace(semantic_key=k, definition={"key": k}) for k in ("x", "a", "z")
    ]
    arranged = ordered_point_definitions(points, pin)
    assert [p["key"] for p in arranged] == ["z", "a", "x"]
    assert (
        arranged[0]["section_context"][0]["description"]
        == "Work the city will commission."
    )
    assert points[-1].definition == {"key": "z"}
    assert ordered_point_definitions(points, {}) == [
        {"key": "a"},
        {"key": "x"},
        {"key": "z"},
    ]
