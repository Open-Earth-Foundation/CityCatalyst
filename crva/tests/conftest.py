import pytest
from fastapi.testclient import TestClient

from app.main import create_app
from app.mock.store import reset_store


@pytest.fixture(autouse=True)
def _mock_env(monkeypatch):
    monkeypatch.setenv("CRVA_MOCK_LATENCY", "0")
    monkeypatch.setenv("CRVA_MOCK_STEP_SECONDS", "0")
    reset_store()


@pytest.fixture
def raw_client():
    return TestClient(create_app())


@pytest.fixture
def client():
    with TestClient(
        create_app(),
        headers={"Authorization": "Bearer test", "X-City-Id": "city-1"},
    ) as c:
        yield c


@pytest.fixture
def crva_id(client):
    """Id of a fresh Riverton CRVA owned by city-1."""
    created = client.post(
        "/crva",
        json={
            "cityId": "city-1",
            "title": "Riverton CRVA",
            "mode": "clima",
            "aiConsent": True,
        },
    )
    return created.json()["id"]
