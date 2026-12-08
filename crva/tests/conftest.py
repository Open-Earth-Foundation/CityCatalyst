import pytest
from fastapi.testclient import TestClient

from app.main import create_app


@pytest.fixture(autouse=True)
def _mock_env(monkeypatch):
    monkeypatch.setenv("CRVA_MOCK_LATENCY", "0")
    monkeypatch.setenv("CRVA_MOCK_STEP_SECONDS", "0")
    # The mock store reset is wired here once the store exists (Task 2).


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
