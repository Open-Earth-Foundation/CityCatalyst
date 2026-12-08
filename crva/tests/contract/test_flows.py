"""Hand-written flows against the upstream (HTTP or in-process, see conftest)."""

import json
import time

import pytest

pytestmark = pytest.mark.contract

POLL_SECONDS = 60
ANSWER = {
    "value": "high",
    "origin": "user",
    "edited": True,
    "confirmed": True,
    "sourceLink": None,
}


def wait_for(fetch, done):
    """Poll ``fetch()`` until ``done(body)``; fail after POLL_SECONDS."""
    deadline = time.monotonic() + POLL_SECONDS
    while True:
        body = fetch()
        if done(body):
            return body
        assert time.monotonic() < deadline, f"timed out waiting, last body: {body}"
        time.sleep(0.2)


@pytest.fixture
def crva_id(base):
    r = base.post(
        "/crva",
        json={
            "cityId": "contract-city",
            "title": "Contract CRVA",
            "mode": "clima",
            "aiConsent": True,
        },
    )
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


def test_upload_poll_completed_then_result(base, crva_id):
    r = base.post(
        f"/crva/{crva_id}/documents",
        files={"file": ("cap-2020.pdf", b"%PDF-1.4", "application/pdf")},
        data={"details": json.dumps({"title": "CAP 2020", "year": 2020})},
    )
    assert r.status_code == 202, r.text
    accepted = r.json()
    (job,) = accepted["jobs"]
    assert job["adapter"]["id"] == "crva.risk_fields"
    run_id = job["runId"]

    run = wait_for(
        lambda: base.get(f"/extraction-runs/{run_id}").json(),
        lambda body: body["status"] in ("completed", "failed"),
    )
    assert run["status"] == "completed"

    result = base.get(f"/extraction-runs/{run_id}/result")
    assert result.status_code == 200, result.text
    body = result.json()
    assert body["contractVersion"] == "1"
    assert body["runId"] == run_id
    assert body["source"]["documentId"] == accepted["document"]["documentId"]
    assert body["observations"]


def test_validate_then_coverage(base, crva_id):
    assert base.post(f"/crva/{crva_id}/source-coverage/validate").status_code == 202
    body = wait_for(
        lambda: base.get(f"/crva/{crva_id}/source-coverage").json(),
        lambda b: b["validation"] == "completed",
    )
    assert body["total"] == 13 and len(body["rows"]) == 13


def test_answers_round_trip(base, crva_id):
    url = f"/crva/{crva_id}/answers"
    put = base.put(
        url, params={"step": "b12"}, json={"b12.extreme_heat.likelihood": ANSWER}
    )
    assert put.status_code == 200, put.text
    got = base.get(url, params={"step": "b12"})
    assert got.json() == {"b12.extreme_heat.likelihood": ANSWER}


def test_missing_bearer_is_401(base, crva_id):
    r = base.get(
        f"/crva/{crva_id}/answers",
        params={"step": "b12"},
        headers={"Authorization": ""},
    )
    assert r.status_code == 401
