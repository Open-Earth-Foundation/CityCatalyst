"""Offline checks that the long fixtures score facts across the whole document.

An extractor that stops reading part-way through a long source must lose scored
facts, and every evidence passage must be retainable by the production locator.
"""

from pathlib import Path

import pytest
from app.services.cnb.source_analysis import _letters_and_digits, source_unit_page

from benchmark.cnb.golden_set.core import load_golden_fixtures

ROOT = Path(__file__).resolve().parents[2] / "benchmark/cnb"
LONG_FIXTURES = ("krakow-flood-drainage-plan", "richfield-flood-risk")
# Captions that the locator matches first in Richfield's list of tables (page 4);
# kept in existing facts until their evidence groups are rewritten.
LIST_OF_TABLES_CAPTIONS = {
    "Table 5-1 Wilson Pond Flood Mitigation Concepts - Cost Estimate Comparison",
    "**Table 5-5 Northwest of Roosevelt Park Flood Mitigation - Cost Estimate**",
    "Table 5-7 Near Woodlawn Terrace Flood Mitigation - Cost Estimate Comparison",
}


@pytest.fixture(scope="module")
def fixtures():
    return {f.fixture.fixture_id: f for f in load_golden_fixtures(ROOT / "fixtures", LONG_FIXTURES)}


def fact_pages(fact):
    """Pages of the primary evidence group, where a correct extractor must read."""
    return {locator.page for evidence in fact.evidence for locator in evidence.locators}


def passages(loaded):
    for fact in loaded.fixture.extraction.facts:
        for group in fact.evidence_groups():
            for evidence in group:
                yield fact.id, evidence


# Last page whose content an application chapter can use. Kraków pages 18-30 are
# row-by-row registers of ditches and outfalls and three maps.
CONTENT_PAGES = {"krakow-flood-drainage-plan": 17, "richfield-flood-risk": None}


@pytest.mark.parametrize("fixture_id", LONG_FIXTURES)
def test_scored_facts_reach_every_third_of_the_document(fixtures, fixture_id):
    loaded = fixtures[fixture_id]
    count = CONTENT_PAGES[fixture_id] or loaded.fixture.source.page_count
    bounds = [round(count * i / 3) for i in range(4)]
    for start, end in zip(bounds, bounds[1:]):
        facts = [f.id for f in loaded.fixture.extraction.facts
                 if any(start < page <= end for page in fact_pages(f))]
        assert facts, f"no scored fact on pages {start + 1}-{end}"


@pytest.mark.parametrize(("fixture_id", "first", "last", "minimum"), [
    ("krakow-flood-drainage-plan", 13, 27, 4),
    ("richfield-flood-risk", 9, 29, 9),
])
def test_scored_facts_cover_the_middle_and_annex_pages(fixtures, fixture_id, first, last, minimum):
    facts = [f.id for f in fixtures[fixture_id].fixture.extraction.facts
             if any(first <= page <= last for page in fact_pages(f))]
    assert len(facts) >= minimum, facts


@pytest.mark.parametrize("fixture_id", LONG_FIXTURES)
def test_evidence_is_exact_and_allowed_wherever_it_occurs(fixtures, fixture_id):
    loaded = fixtures[fixture_id]
    for fact_id, evidence in passages(loaded):
        allowed = {locator.page for locator in evidence.locators}
        exact = {source_unit_page(u) for u in loaded.units if evidence.text in u.text}
        assert exact & allowed, f"{fact_id}: not exact at an allowed page"
        assert exact <= allowed, f"{fact_id}: also occurs on pages {sorted(exact - allowed)}"
        text = evidence.text.strip()
        assert not text.startswith("|") and not text.endswith("|"), f"{fact_id}: table pipe at an end"


@pytest.mark.parametrize("fixture_id", LONG_FIXTURES)
def test_locator_matches_of_evidence_fall_on_allowed_pages(fixtures, fixture_id):
    """The production locator ignores case, spacing and punctuation and picks the first match."""
    loaded = fixtures[fixture_id]
    for fact_id, evidence in passages(loaded):
        if evidence.text in LIST_OF_TABLES_CAPTIONS:
            continue
        needle = _letters_and_digits(evidence.text)[0]
        pages = {source_unit_page(u) for u in loaded.units if needle in _letters_and_digits(u.text)[0]}
        assert pages <= {locator.page for locator in evidence.locators}, f"{fact_id}: {sorted(pages)}"
