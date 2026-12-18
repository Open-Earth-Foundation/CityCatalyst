import json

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


PDF = ("cap-2020.pdf", b"%PDF-1.4", "application/pdf")


def upload(client, crva_id, details=None, file=PDF, headers=None):
    data = {"details": json.dumps(details)} if details is not None else None
    r = client.post(
        f"/crva/{crva_id}/documents",
        files={"file": file},
        data=data,
        headers=headers,
    )
    assert r.status_code == 202, r.text
    return r.json()
