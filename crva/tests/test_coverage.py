import json

import pytest

from app.mock.store import store
from tests.conftest import upload


def validate(client, crva_id):
    r = client.post(f"/crva/{crva_id}/source-coverage/validate")
    assert r.status_code == 202, r.text
    return r.json()


def coverage(client, crva_id):
    r = client.get(f"/crva/{crva_id}/source-coverage")
    assert r.status_code == 200, r.text
    return r.json()


def test_validate_then_coverage_has_13_rows(client, crva_id):
    assert validate(client, crva_id) == {"status": "running"}
    body = coverage(client, crva_id)
    assert body["total"] == 13 and len(body["rows"]) == 13
    assert body["validation"] == "completed"
    done = [r for r in body["rows"] if r["status"] in ("covered", "provided")]
    assert body["covered"] == len(done) > 0
    row = body["rows"][0]
    assert set(row) == {
        "n",
        "name",
        "usualNames",
        "helper",
        "status",
        "matchedDocs",
        "notFoundIn",
    }


def test_idle_before_validation_has_pending_rows(client, crva_id):
    body = coverage(client, crva_id)
    assert body["validation"] == "idle"
    statuses = {r["n"]: r["status"] for r in body["rows"]}
    assert statuses[1] == "provided" and statuses[5] == "pending"
    assert body["covered"] == 2


def test_rows_pending_while_running(client, crva_id, monkeypatch):
    monkeypatch.setenv("CRVA_MOCK_STEP_SECONDS", "60")
    validate(client, crva_id)
    body = coverage(client, crva_id)
    assert body["validation"] == "running"
    assert body["rows"][4]["status"] == "pending"


def test_matched_docs_map_to_uploaded_document_ids(client, crva_id):
    file = ("climate_action_plan_2020.pdf", b"%PDF", "application/pdf")
    doc_id = upload(client, crva_id, file=file)["document"]["documentId"]
    validate(client, crva_id)
    rows = {r["n"]: r for r in coverage(client, crva_id)["rows"]}
    assert rows[5]["matchedDocs"] == [doc_id]
    assert rows[7]["matchedDocs"] == ["weather_station_records_2024.pdf"]


def request_source(client, crva_id, core_source=4):
    return client.post(
        f"/crva/{crva_id}/source-requests",
        json={
            "coreSource": core_source,
            "toName": "Ana",
            "toEmail": "ana@riverton.example",
            "message": "Please share it.",
        },
    )


def test_source_request_marks_row_requested(client, crva_id):
    r = request_source(client, crva_id)
    assert r.status_code == 201
    assert r.json()["coreSource"] == 4 and r.json()["toEmail"] == "ana@riverton.example"
    for _ in range(2):
        rows = {x["n"]: x for x in coverage(client, crva_id)["rows"]}
        assert rows[4]["status"] == "requested"
        validate(client, crva_id)


@pytest.mark.parametrize("n", [0, 14])
def test_source_request_out_of_range_is_422(client, crva_id, n):
    assert request_source(client, crva_id, n).status_code == 422


def test_patch_details_resets_coverage_validation(client, crva_id):
    doc_id = upload(client, crva_id)["document"]["documentId"]
    validate(client, crva_id)
    assert coverage(client, crva_id)["validation"] == "completed"
    r = client.patch(f"/documents/{doc_id}", json={"title": "New"})
    assert r.status_code == 200
    assert coverage(client, crva_id)["validation"] == "idle"


def test_delete_crva_drops_coverage_state(client, crva_id):
    validate(client, crva_id)
    assert crva_id in store.coverage
    assert client.delete(f"/crva/{crva_id}").status_code == 204
    assert crva_id not in store.coverage


def test_coverage_other_city_404(client, crva_id):
    other = {"X-City-Id": "city-2"}
    assert (
        client.get(f"/crva/{crva_id}/source-coverage", headers=other).status_code == 404
    )
    assert (
        client.post(
            f"/crva/{crva_id}/source-coverage/validate", headers=other
        ).status_code
        == 404
    )
    body = json.dumps({"coreSource": 1, "toName": "a", "toEmail": "b", "message": "c"})
    r = client.post(
        f"/crva/{crva_id}/source-requests",
        content=body,
        headers={**other, "Content-Type": "application/json"},
    )
    assert r.status_code == 404
