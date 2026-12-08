import json
from datetime import UTC, datetime

import pytest

from app.mock.store import store
from tests.conftest import PDF, upload


def test_upload_returns_document_source_and_job(client, crva_id):
    body = upload(client, crva_id)
    doc = body["document"]
    assert doc["version"] == 1 and doc["file"] == "cap-2020.pdf"
    assert body["source"] == {"documentId": doc["documentId"], "version": 1}
    assert body["jobs"][0]["categories"] == ["crva_risk_fields"]
    assert doc["latestRun"]["runId"] == body["jobs"][0]["runId"]
    assert doc["details"]["title"] is None and doc["checks"] == []


def test_upload_without_file_is_422(client, crva_id):
    assert client.post(f"/crva/{crva_id}/documents").status_code == 422


def test_upload_non_pdf_is_422(client, crva_id):
    r = client.post(
        f"/crva/{crva_id}/documents",
        files={"file": ("notes.txt", b"x", "text/plain")},
    )
    assert r.status_code == 422


def test_upload_over_20_mb_is_422(client, crva_id):
    big = b"%PDF" + b"0" * (20 * 1024 * 1024)
    r = client.post(
        f"/crva/{crva_id}/documents",
        files={"file": ("big.pdf", big, "application/pdf")},
    )
    assert r.status_code == 422 and "20 MB" in r.json()["detail"]


def test_a_crva_holds_at_most_50_documents(client, crva_id):
    for _ in range(50):
        upload(client, crva_id)
    r = client.post(f"/crva/{crva_id}/documents", files={"file": PDF})
    assert r.status_code == 422 and "50" in r.json()["detail"]


def test_upload_invalid_details_is_422(client, crva_id):
    r = client.post(
        f"/crva/{crva_id}/documents",
        files={"file": PDF},
        data={"details": "{not json"},
    )
    assert r.status_code == 422


def test_upload_to_unknown_crva_is_404(client):
    r = client.post("/crva/nope/documents", files={"file": PDF})
    assert r.status_code == 404


def test_known_filename_uses_prototype_details(client, crva_id):
    file = ("climate_action_plan_2020.pdf", b"%PDF", "application/pdf")
    doc = upload(client, crva_id, file=file)["document"]
    assert doc["details"]["title"] == "Climate Action Plan 2020"
    assert doc["details"]["covers"] == [4, 5, 6]


@pytest.mark.parametrize("covers", [[0], [14]])
def test_covers_outside_the_13_essential_sources_is_422(client, crva_id, covers):
    r = client.post(
        f"/crva/{crva_id}/documents",
        files={"file": PDF},
        data={"details": json.dumps({"covers": covers})},
    )
    assert r.status_code == 422


def test_explicit_details_win_over_filename_match(client, crva_id):
    file = ("climate_action_plan_2020.pdf", b"%PDF", "application/pdf")
    doc = upload(client, crva_id, {"title": "Mine"}, file=file)["document"]
    assert doc["details"]["title"] == "Mine"
    assert doc["details"]["publisher"] is None


def test_list_is_newest_first(client, crva_id):
    first = upload(client, crva_id)["document"]["documentId"]
    second = upload(client, crva_id)["document"]["documentId"]
    ids = [d["documentId"] for d in client.get(f"/crva/{crva_id}/documents").json()]
    assert ids == [second, first]


def test_get_document(client, crva_id):
    doc = upload(client, crva_id)["document"]
    got = client.get(f"/documents/{doc['documentId']}").json()
    assert got["documentId"] == doc["documentId"]
    assert got["latestRun"]["status"] == "completed"


def test_checks_flag_old_year_wide_area_and_licence(client, crva_id):
    old = datetime.now(UTC).year - 11
    details = {"year": old, "area": "meridia", "licence": "internal"}
    checks = upload(client, crva_id, details)["document"]["checks"]
    assert {c["kind"]: c["ok"] for c in checks} == {
        "year": False,
        "area": False,
        "licence": False,
    }
    assert all(c["message"] for c in checks)


def test_checks_pass_for_recent_city_shareable(client, crva_id):
    year = datetime.now(UTC).year - 10
    details = {"year": year, "area": "riverton_city", "licence": "public"}
    checks = upload(client, crva_id, details)["document"]["checks"]
    assert [c["ok"] for c in checks] == [True, True, True]


def test_checks_omit_missing_details(client, crva_id):
    checks = upload(client, crva_id, {"year": 2024})["document"]["checks"]
    assert [c["kind"] for c in checks] == ["year"]


def test_patch_merges_details_and_recomputes_checks(client, crva_id):
    doc = upload(client, crva_id, {"title": "T", "year": 2024})["document"]
    r = client.patch(f"/documents/{doc['documentId']}", json={"licence": "internal"})
    assert r.status_code == 200
    body = r.json()
    assert body["details"]["title"] == "T" and body["details"]["year"] == 2024
    assert {c["kind"]: c["ok"] for c in body["checks"]} == {
        "year": True,
        "licence": False,
    }


def test_delete_document_removes_its_runs(client, crva_id):
    body = upload(client, crva_id)
    doc_id = body["document"]["documentId"]
    run_id = body["jobs"][0]["runId"]
    assert client.delete(f"/documents/{doc_id}").status_code == 204
    assert client.get(f"/documents/{doc_id}").status_code == 404
    assert client.get(f"/extraction-runs/{run_id}").status_code == 404
    assert store.runs == {}


def test_delete_crva_removes_documents_and_runs(client, crva_id):
    upload(client, crva_id)
    assert client.delete(f"/crva/{crva_id}").status_code == 204
    assert store.documents == {} and store.runs == {}


def test_document_from_other_city_is_404(client, crva_id):
    body = upload(client, crva_id)
    doc_id = body["document"]["documentId"]
    run_id = body["jobs"][0]["runId"]
    other = {"X-City-Id": "city-2"}
    assert client.get(f"/documents/{doc_id}", headers=other).status_code == 404
    assert (
        client.patch(f"/documents/{doc_id}", json={}, headers=other).status_code == 404
    )
    assert client.delete(f"/documents/{doc_id}", headers=other).status_code == 404
    assert client.get(f"/crva/{crva_id}/documents", headers=other).status_code == 404
    assert client.get(f"/extraction-runs/{run_id}", headers=other).status_code == 404
    assert (
        client.get(f"/extraction-runs/{run_id}/result", headers=other).status_code
        == 404
    )


def test_routes_require_auth_and_city(raw_client, client, crva_id):
    doc_id = upload(client, crva_id)["document"]["documentId"]
    assert raw_client.get(f"/documents/{doc_id}").status_code == 401
    r = raw_client.get(f"/documents/{doc_id}", headers={"Authorization": "Bearer x"})
    assert r.status_code == 422
