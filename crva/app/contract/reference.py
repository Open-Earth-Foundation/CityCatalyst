"""Reference contract: the pick lists served by GET /crva/taxonomy."""

from typing import Literal

from app.contract.base import ApiModel


class TaxonomyItem(ApiModel):
    """A pick-list entry. Answer, level and suggestion keys use `id`."""

    id: str
    label: str


class KeySector(TaxonomyItem):
    sub_sectors: list[TaxonomyItem]


class LevelItem(TaxonomyItem):
    description: str


class ScenarioItem(TaxonomyItem):
    required: bool


class AreaItem(TaxonomyItem):
    scope: Literal["city", "wider"]


class LicenceItem(TaxonomyItem):
    shareable: bool


class EssentialSource(ApiModel):
    """One of the 13 essential sources on the coverage checklist."""

    n: int
    name: str
    usual_names: list[str]
    helper: str


class Taxonomy(ApiModel):
    hazards: list[TaxonomyItem]
    key_sectors: list[KeySector]
    group_options: list[TaxonomyItem]
    ipcc_terms: list[TaxonomyItem]
    levels: list[LevelItem]
    timescales: list[TaxonomyItem]
    scenarios: list[ScenarioItem]
    areas: list[AreaItem]
    languages: list[TaxonomyItem]
    licences: list[LicenceItem]
    feature_types: list[TaxonomyItem]
    feature_effects: list[TaxonomyItem]
    factor_categories: list[TaxonomyItem]
    essential_sources: list[EssentialSource]
