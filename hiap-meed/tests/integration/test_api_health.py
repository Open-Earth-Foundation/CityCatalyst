"""
Integration tests for API health and basic endpoints.
"""

import logging

import pytest
from fastapi.testclient import TestClient


@pytest.mark.integration
class TestAPIHealth:
    """Test cases for API health and basic functionality."""

    def test_health_endpoint(
        self, client: TestClient, caplog: pytest.LogCaptureFixture
    ) -> None:
        """Check the health response and the debug-only handler message."""
        with caplog.at_level(logging.DEBUG, logger="app"):
            response = client.get("/health")

        assert response.status_code == 200
        assert response.json() == {"status": "healthy"}
        message = ("app.main", logging.DEBUG, "Health check endpoint called")
        assert message in caplog.record_tuples

    def test_health_access_logging(self, caplog: pytest.LogCaptureFixture) -> None:
        """Only a successful GET /health should be silent in Uvicorn's INFO logs."""
        caplog.set_level(logging.INFO, logger="uvicorn.access")
        access = logging.getLogger("uvicorn.access")

        # TestClient bypasses Uvicorn, so emit its access records directly.
        message = '%s - "%s %s HTTP/%s" %d'
        access.info(message, "client", "GET", "/health", "1.1", 200)
        assert not [r for r in caplog.records if r.name == "uvicorn.access"]

        visible = [
            ("client", "GET", "/health", "1.1", 429),
            ("client", "GET", "/health", "1.1", 503),
            ("client", "GET", "/health?q=1", "1.1", 200),
            ("client", "GET", "/", "1.1", 200),
            ("client", "POST", "/health", "1.1", 200),
        ]
        for args in visible:
            access.info(message, *args)
        assert [r.args for r in caplog.records if r.name == "uvicorn.access"] == visible

        access.warning(message, "client", "GET", "/health", "1.1", 200)
        assert caplog.records[-1].levelno == logging.WARNING

    def test_docs_endpoint_accessible(self, client):
        """Test that the documentation endpoint is accessible."""
        response = client.get("/docs")
        assert response.status_code == 200
        assert "text/html" in response.headers["content-type"]

    def test_openapi_schema_accessible(self, client):
        """Test that the OpenAPI schema is accessible."""
        response = client.get("/openapi.json")

        assert response.status_code == 200
        data = response.json()

        assert "openapi" in data
        assert data["info"]["title"] == "HIAP-MEED"
        response_schemas = [
            "ExclusionPreviewApiResponse",
            "PrioritizerApiResponse",
            "CityActionReportApiResponse",
            "ExplanationTranslationApiResponse",
            "CityAttributesResponse",
            "ActionPathwaysResponse",
            "ActionPolicyScoresResponse",
            "ActionMitigationScoresResponse",
            "ActionFinancialScoresResponse",
            "ClimateFinanceOpportunitiesResponse",
            "ClimateFinanceProjectsResponse",
        ]
        for schema_name in response_schemas:
            assert data["components"]["schemas"][schema_name]["properties"]["meta"][
                "$ref"
            ].endswith("/ApiResponseMeta")
        for schema_name in (
            "ExclusionPreviewApiRequest",
            "PrioritizerApiRequest",
            "CityActionReportApiRequest",
            "ExplanationTranslationApiRequest",
        ):
            request_properties = data["components"]["schemas"][schema_name][
                "properties"
            ]
            assert request_properties["meta"]["$ref"].endswith("/ApiRequestMeta")
            assert "requestId" not in request_properties
            assert "meta" in data["components"]["schemas"][schema_name]["required"]
        ranked_action_schema = data["components"]["schemas"]["RankedActionResult"]
        evidence_summary_property = ranked_action_schema["properties"]["evidence_summary"]
        assert evidence_summary_property["$ref"].endswith(
            "/RankedActionEvidenceSummary"
        )
        city_result_schema = data["components"]["schemas"]["PrioritizerApiCityResult"]
        assert city_result_schema["properties"]["removed_actions"]["items"][
            "$ref"
        ].endswith("/RemovedActionSummary")
        removed_action_schema = data["components"]["schemas"]["RemovedActionSummary"]
        removed_action_properties = removed_action_schema["properties"]
        assert removed_action_properties["legal"]["anyOf"][0]["$ref"].endswith(
            "/RemovedActionLegalEvidence"
        )
        removed_action_legal_schema = data["components"]["schemas"][
            "RemovedActionLegalEvidence"
        ]
        removed_action_legal_properties = removed_action_legal_schema["properties"]
        assert {
            "verdict_category",
            "verdict_score",
            "ownership_description",
            "restrictions_description",
            "legal_justification",
            "legal_references",
        }.issubset(removed_action_legal_properties.keys())
        self._assert_localized_legal_fields(removed_action_legal_properties)

        feasibility_schema = data["components"]["schemas"][
            "RankedActionFeasibilityEvidenceSummary"
        ]
        feasibility_properties = feasibility_schema["properties"]
        assert feasibility_properties["legal"]["$ref"].endswith(
            "/RankedActionFeasibilityLegalEvidence"
        )
        assert feasibility_properties["mitigation_feasibility"]["$ref"].endswith(
            "/RankedActionFeasibilityMitigationEvidence"
        )
        assert feasibility_properties["financial_feasibility"]["$ref"].endswith(
            "/RankedActionFeasibilityFinancialEvidence"
        )
        legal_schema = data["components"]["schemas"][
            "RankedActionFeasibilityLegalEvidence"
        ]
        legal_properties = legal_schema["properties"]
        assert {
            "ownership_category",
            "ownership_score",
            "ownership_description",
            "restrictions_category",
            "restrictions_score",
            "restrictions_description",
            "legal_justification",
            "legal_references",
        }.issubset(legal_properties.keys())
        self._assert_localized_legal_fields(legal_properties)
        hard_filter_schema = data["components"]["schemas"][
            "HardFilterEvidenceSummary"
        ]
        assert hard_filter_schema["properties"]["legal_assessment_summary"][
            "anyOf"
        ][0]["$ref"].endswith("/HardFilterLegalAssessmentSummary")
        hard_filter_legal_schema = data["components"]["schemas"][
            "HardFilterLegalAssessmentSummary"
        ]
        hard_filter_legal_properties = hard_filter_legal_schema["properties"]
        assert {
            "ownership_description",
            "restrictions_description",
            "legal_justification",
            "legal_references",
        }.issubset(hard_filter_legal_properties.keys())
        self._assert_localized_legal_fields(hard_filter_legal_properties)

    @staticmethod
    def _assert_localized_legal_fields(properties):
        """Assert legal prose uses language-keyed maps without suffix fields."""
        for field_name in (
            "ownership_description",
            "restrictions_description",
            "legal_justification",
        ):
            assert properties[field_name]["additionalProperties"]["type"] == "string"
            assert properties[field_name]["type"] == "object"
        assert "ownership_description_es" not in properties
        assert "restrictions_description_es" not in properties
        assert "legal_justification_en" not in properties
