"""
Integration tests for API health and basic endpoints.
"""

import logging
import sys
from pathlib import Path

import pytest

# Add the app directory to the Python path
app_dir = Path(__file__).parent.parent.parent / "app"
sys.path.insert(0, str(app_dir))


@pytest.mark.integration
class TestAPIHealth:
    """Test cases for API health and basic functionality."""

    def test_root_endpoint(self, client):
        """Test the root health check endpoint."""
        response = client.get("/")

        assert response.status_code == 200
        data = response.json()

        assert "message" in data
        assert "docs_url" in data
        assert "status" in data
        assert data["status"] == "healthy"
        assert data["message"] == "High Impact Actions Prioritizer API"

    def test_health_logging(self, client, caplog) -> None:
        """Check the handler and the access records Uvicorn emits outside TestClient."""
        caplog.set_level(logging.INFO)
        assert client.get("/").status_code == 200
        assert "Health check endpoint called" not in caplog.text

        access = logging.getLogger("uvicorn.access")
        for path, status in [("/", 200), ("/docs", 200), ("/?q=1", 200), ("/", 503)]:
            access.info('%s - "%s %s HTTP/%s" %d', "client", "GET", path, "1.1", status)

        assert [r.args for r in caplog.records if r.name == "uvicorn.access"] == [
            ("client", "GET", "/docs", "1.1", 200),
            ("client", "GET", "/?q=1", "1.1", 200),
            ("client", "GET", "/", "1.1", 503),
        ]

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
        assert "info" in data
        assert data["info"]["title"] == "High Impact Actions Prioritizer"
