"""Contract fixtures: the upstream under test is HTTP when CRVA_CONTRACT_BASE_URL is set, else the mock in-process."""

import os

import httpx
import pytest
from fastapi.testclient import TestClient

from app.main import create_app

BASE_URL = os.environ.get("CRVA_CONTRACT_BASE_URL")
CONTRACT_HEADERS = {
    "Authorization": "Bearer contract-test",
    "X-City-Id": "contract-city",
}


@pytest.fixture
def base():
    """A client for the upstream that sends the contract Bearer token and city header."""
    if BASE_URL:
        with httpx.Client(base_url=BASE_URL, headers=CONTRACT_HEADERS, timeout=30) as c:
            yield c
    else:
        with TestClient(create_app(), headers=CONTRACT_HEADERS) as c:
            yield c
