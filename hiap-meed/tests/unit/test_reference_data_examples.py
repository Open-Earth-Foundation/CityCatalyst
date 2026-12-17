"""Executable examples of the public reference-data responses.

One representative success payload per reference-data route, validated against
the strict response models. The models forbid unknown fields, so a payload that
stops validating means the public contract changed: update the example here
and tell the frontend consumers.
"""

from __future__ import annotations

import pytest
from pydantic import BaseModel, ValidationError

from app.modules.reference_data.models import (
    ActionFinancialScoresResponse,
    ActionMitigationScoresResponse,
    ActionPathwaysResponse,
    ActionPolicyScoresResponse,
    CityAttributesResponse,
    ClimateFinanceOpportunitiesResponse,
    ClimateFinanceProjectsResponse,
)


def _meta(total_records: int) -> dict:
    return {
        "requestId": "example-request-id",
        "generatedAtUtc": "2026-08-05T12:00:00Z",
        "totalRecords": total_records,
    }


def _financial_row(action_id: str, scored: bool) -> dict:
    return {
        "action_id": action_id,
        "action_name": "Improve energy efficiency in municipal buildings",
        "sector": "stationary_energy",
        "financial_feasibility": 0.66 if scored else None,
        "route": "technical_assistance" if scored else None,
        "reason": "Several municipal support routes are available.",
        "inputs": {
            "action": {
                "capital_intensity": 0.8 if scored else None,
                "preparation_complexity": 0.9 if scored else None,
            },
            "city": {"profile": "delivery-ready" if scored else None},
            "finance": {
                "fund_access": "direct" if scored else None,
                "n_reachable_opportunities": 17 if scored else None,
            },
            "evidence": {"n_existing_projects": 6 if scored else None},
        },
    }


# (route, response model, example payload)
EXAMPLES: list[tuple[str, type[BaseModel], dict]] = [
    (
        "GET /v1/cities/{locode}/attributes",
        CityAttributesResponse,
        {
            "city": {
                "locode": "CL IQQ",
                "city_name": "Iquique",
                "country_code": "CL",
                "region_name": "Tarapacá",
                "population_size": 191468,
                "area_km2": 2242.1,
                "population_density": 85.4,
                "indicators": [
                    {
                        "key": "unemployment_rate",
                        "value": 8.1,
                        "unit": "%",
                        "category": "economic",
                    }
                ],
            },
            "meta": _meta(1),
            "warnings": [],
        },
    ),
    (
        "GET /v1/action-pathways?language=es",
        ActionPathwaysResponse,
        {
            "actions": [
                {
                    "action_id": "c40_0012",
                    "action_name": "Improve energy efficiency in municipal buildings",
                    "action_type": "mitigation",
                    "description": "Retrofit municipal buildings and improve energy management.",
                    "name_i18n": {
                        "es": "Mejorar la eficiencia energética de los edificios municipales"
                    },
                    "description_i18n": {
                        "es": "Rehabilitar edificios municipales y mejorar la gestión energética."
                    },
                    "investment_cost": "medium",
                    "implementation_timeline": "5-10 years",
                    "co_benefits": {
                        "air_quality": {
                            "impact_relationship": "direct",
                            "impact_text": "Cleaner urban air",
                            "impact_numeric": 2,
                            "methodology": "Source assessment",
                        }
                    },
                    "emissions": {
                        "sector_number": "I",
                        "subsector_number": [1],
                        "gpc_reference_number": ["I.1.1"],
                        "impact_relationship": "reduces",
                        "impact_text": "Lower building emissions",
                        "impact_numeric": -2,
                        "methodology": "Source assessment",
                    },
                }
            ],
            "meta": _meta(1),
            "warnings": [],
        },
    ),
    (
        "GET /v1/cities/{locode}/action-policy-scores",
        ActionPolicyScoresResponse,
        {
            "locode": "CL IQQ",
            "scores": [
                {
                    "action_id": "c40_0012",
                    "policy_support_score": 0.78,
                    "policy_support_category": "strong",
                    "finding_count": 4,
                    "document_count": 2,
                    "policy_evidence": [
                        {
                            "document_type": "framework",
                            "scope": "national",
                            "document_name": "National Energy Efficiency Plan",
                            "signal_type": "funding",
                            "signal_relation": "funds",
                            "signal_strength": "high",
                            "doc_relevance": "medium",
                            "evidence_strength": 0.8,
                        },
                        {
                            # Unknown document types stay in the response with scope null.
                            "document_type": None,
                            "scope": None,
                            "document_name": None,
                            "signal_type": None,
                            "signal_relation": None,
                            "signal_strength": None,
                            "doc_relevance": None,
                            "evidence_strength": None,
                        },
                    ],
                }
            ],
            "aggregates": {"national": 0.78, "regional": 0.72, "municipal": 0.69},
            "meta": _meta(1),
            "warnings": [],
        },
    ),
    (
        "GET /v1/cities/{locode}/action-mitigation-feasibility-scores?country_code=CL",
        ActionMitigationScoresResponse,
        {
            "locode": "CL IQQ",
            "country_code": "CL",
            "scores": [
                {
                    "action_id": "c40_0012",
                    "action_score": 0.71,
                    "rank_within_city": 8,
                    "dimension_scores": {"technical": 0.8, "institutional": 0.62},
                }
            ],
            "meta": _meta(1),
            "warnings": [],
        },
    ),
    (
        "GET /v1/cities/{locode}/climate-finance/feasibility?country_code=CL",
        ActionFinancialScoresResponse,
        {
            "locode": "CL IQQ",
            "country_code": "CL",
            # Scored rows first, then rows without a source score (all inputs null).
            "data": [_financial_row("c40_0012", True), _financial_row("c40_0099", False)],
            "meta": _meta(2),
            "warnings": [],
        },
    ),
    (
        "GET /v1/climate-finance/opportunities?country_code=CL&sector=...&route=...",
        ClimateFinanceOpportunitiesResponse,
        {
            "current": [
                {
                    "opportunity_name": "Municipal Energy Technical Assistance Facility",
                    "funder_name": "Example Development Bank",
                    "instrument": "technical_assistance",
                    "status": "open",
                    "source_url": "https://example.org/facility",
                }
            ],
            "monitor": [
                {
                    "opportunity_name": "Annual Sustainable Cities Call",
                    "funder_name": "Example Climate Fund",
                    "instrument": "grant",
                    "status": "closed",
                    "recurrence": "annual",
                    "source_url": "https://example.org/annual-call",
                }
            ],
            "meta": _meta(2),
            "warnings": [],
        },
    ),
    (
        "GET /v1/climate-finance/projects?country_code=CL&action_id=c40_0012",
        ClimateFinanceProjectsResponse,
        {
            "projects": [
                {
                    "project_name": "Municipal Building Retrofit Programme",
                    "project_name_i18n": {
                        "en": "Municipal Building Retrofit Programme",
                        "es": "Programa municipal de rehabilitación de edificios",
                    },
                    "sector": "stationary_energy",
                    "sector_i18n": {
                        "en": "Stationary energy",
                        "es": "Energía estacionaria",
                    },
                    "jurisdiction": "Valparaíso",
                    "lifecycle_stage": "implementation",
                    "funding_channel": "public investment",
                    "cost_total": 71987,
                    "amount_unit": "CLP_thousands",
                    "funding_sources": [
                        {
                            "cycle": "2025",
                            "amount": 71987,
                            "amount_unit": "CLP_thousands",
                            "funder_name": "Regional Development Fund",
                        }
                    ],
                    "action_matches": [
                        {"action_id": "c40_0012", "confidence": "goal_aligned"}
                    ],
                }
            ],
            "meta": _meta(1),
            "warnings": [],
        },
    ),
]


@pytest.mark.parametrize(
    ("route", "model", "payload"), EXAMPLES, ids=[example[0] for example in EXAMPLES]
)
def test_reference_data_example_matches_response_model(
    route: str, model: type[BaseModel], payload: dict
) -> None:
    contract_changed = (
        f"{route}: {model.__name__} no longer matches the documented example. If the "
        "change is intended, update EXAMPLES in this file and notify frontend "
        "consumers of the contract change; otherwise restore the model."
    )
    try:
        validated = model.model_validate(payload)
    except ValidationError as exc:
        pytest.fail(f"{contract_changed}\n{exc}")
    # Serializing gives the example back: no documented field is dropped or renamed.
    assert validated.model_dump(mode="json") == payload, contract_changed


@pytest.mark.parametrize(
    ("route", "model", "payload"), EXAMPLES, ids=[example[0] for example in EXAMPLES]
)
def test_reference_data_responses_reject_undocumented_fields(
    route: str, model: type[BaseModel], payload: dict
) -> None:
    try:
        model.model_validate({**payload, "undocumented_field": True})
    except ValidationError as exc:
        if any(error["type"] == "extra_forbidden" for error in exc.errors()):
            return
        pytest.fail(f"{route}: unexpected validation error for an extra field:\n{exc}")
    pytest.fail(
        f"{route}: {model.__name__} accepted an undocumented field. Response models "
        "must keep model_config extra='forbid' (and so must their nested models) "
        "so the public contract stays strict."
    )
