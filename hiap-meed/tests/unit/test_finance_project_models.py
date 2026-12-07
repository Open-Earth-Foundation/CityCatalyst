"""Tests for the comparable climate-finance project models and their i18n maps."""

from __future__ import annotations

from typing import Any

import pytest

from app.modules.prioritizer.internal_models import ClimateFinanceProjectsFetchResult
from app.modules.prioritizer.models import ClimateFinanceProjectApiItem
from app.modules.reference_data.response_builders import (
    build_climate_finance_projects_response,
)
from app.services import climate_finance_projects_api
from app.services.climate_finance_projects_api import ClimateFinanceProjectsApiService


def _api_item(**overrides: Any) -> dict[str, Any]:
    """Build one Global API project row with `overrides` applied."""
    item: dict[str, Any] = {
        "project_name": "Solar Gathering 2.0",
        "project_name_i18n": {"en": "Solar Gathering 2.0", "es": "Encuentro Solar 2.0"},
        "sector": "stationary_energy",
        "sector_i18n": {"en": "Stationary energy", "es": "Energía estacionaria"},
        "jurisdiction": "Linares",
        "lifecycle_stage": "completed",
        "funding_channel": "grant",
        "cost_total": 120000,
        "amount_unit": "CLP",
        "funding_sources": [],
        "action_matches": [{"action_id": "c40_0001", "confidence": "high"}],
    }
    item.update(overrides)
    return item


def _fetch_projects(
    monkeypatch: pytest.MonkeyPatch, item: dict[str, Any]
) -> ClimateFinanceProjectsFetchResult:
    """Run the real projects client against a canned Global API payload."""
    payload = {"meta": {"total": 1, "count": 1}, "data": [item]}
    monkeypatch.setattr(
        climate_finance_projects_api,
        "get_json_with_retries",
        lambda **kwargs: (payload, 200),
    )
    service = ClimateFinanceProjectsApiService(base_url="https://global-api.test")
    return service.get_projects(action_id="c40_0001", country_code="CL")


@pytest.mark.parametrize("field", ["project_name_i18n", "sector_i18n"])
def test_omitted_i18n_map_defaults_to_empty_mapping(field: str) -> None:
    """An API item without an i18n map validates with an empty mapping."""
    item = _api_item()
    del item[field]

    parsed = ClimateFinanceProjectApiItem.model_validate(item)

    assert getattr(parsed, field) == {}


def test_i18n_maps_reach_record_and_reference_data_response(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Both i18n maps survive the client record and the reference-data response."""
    result = _fetch_projects(monkeypatch, _api_item())

    record = result.projects[0]
    assert record.project_name_i18n == {
        "en": "Solar Gathering 2.0",
        "es": "Encuentro Solar 2.0",
    }
    assert record.sector_i18n == {"en": "Stationary energy", "es": "Energía estacionaria"}

    response = build_climate_finance_projects_response(result, request_id="req-1")
    project = response.projects[0]
    assert project.project_name_i18n == record.project_name_i18n
    assert project.sector_i18n == record.sector_i18n


def test_omitted_i18n_maps_reach_reference_data_response_as_empty(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Omitted i18n maps reach the record and reference-data response as {}."""
    item = _api_item()
    del item["project_name_i18n"]
    del item["sector_i18n"]

    result = _fetch_projects(monkeypatch, item)
    response = build_climate_finance_projects_response(result, request_id="req-1")

    assert result.projects[0].project_name_i18n == {}
    assert result.projects[0].sector_i18n == {}
    assert response.projects[0].project_name_i18n == {}
    assert response.projects[0].sector_i18n == {}


@pytest.mark.xfail(
    strict=True,
    reason=(
        "finance_project.project_name_i18n and sector_i18n are nullable JSONB that "
        "Global API returns as is, but the HIAP model rejects null for both maps."
    ),
)
@pytest.mark.parametrize("field", ["project_name_i18n", "sector_i18n"])
def test_null_i18n_map_validates_to_empty_mapping(field: str) -> None:
    """An API item with a null i18n map validates with an empty mapping."""
    parsed = ClimateFinanceProjectApiItem.model_validate(_api_item(**{field: None}))

    assert getattr(parsed, field) == {}
