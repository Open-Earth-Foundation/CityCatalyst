from app.mock.fixtures.loader import load_fixture
from app.mock.store import store
from tests.test_assessment import FIELD_IDS
from tests.test_documents import PDF, upload


def run_of(client, crva_id, **kwargs):
    return upload(client, crva_id, **kwargs)["jobs"][0]["runId"]


def test_upload_then_poll_to_result(client, crva_id):
    r = client.post(f"/crva/{crva_id}/documents", files={"file": PDF})
    assert r.status_code == 202
    body = r.json()
    job = body["jobs"][0]
    assert job["status"] == "queued"
    assert job["adapter"] == {"id": "crva.risk_fields", "version": "0.1.0"}
    run = client.get(f"/extraction-runs/{job['runId']}").json()
    assert run["status"] == "completed" and run["resultRef"] == (
        f"extraction-result:{job['runId']}"
    )
    assert run["error"] is None and run["reviewRequired"] is True
    assert run["source"] == body["source"]
    assert run["counts"] == {"candidates": 19, "verified": 18, "needsReview": 1}
    assert run["coverage"]["requestedScope"] == "full_document"
    assert run["coverage"]["documentPages"] == 96
    assert run["coverage"]["modelReportedReviewed"] == 96
    pages = {
        e["page"]
        for e in load_fixture("extraction")["evidence"]
        if e["id"]
        in {
            o["claimEvidence"]["value"]
            for o in load_fixture("extraction")["observations"]
            if o["verification"]["status"] == "verified"
        }
    }
    assert run["coverage"]["pagesWithVerifiedEvidence"] == len(pages) > 0
    result = client.get(f"/extraction-runs/{job['runId']}/result").json()
    assert result["contractVersion"] == "1"
    assert result["runId"] == job["runId"]
    assert result["source"]["documentId"] == body["source"]["documentId"]
    fields = {o["fieldId"] for o in result["observations"]}
    assert fields <= {f["fieldId"] for f in result["coverage"]["fields"]} == FIELD_IDS


def test_results_are_independent_and_fixture_untouched(client, crva_id):
    before = load_fixture("extraction")["runId"]
    run_a, run_b = run_of(client, crva_id), run_of(client, crva_id)
    a = client.get(f"/extraction-runs/{run_a}/result").json()
    b = client.get(f"/extraction-runs/{run_b}/result").json()
    assert a["runId"] == run_a and b["runId"] == run_b != a["runId"]
    assert a["source"]["documentId"] != b["source"]["documentId"]
    fixture = load_fixture("extraction")
    assert fixture["runId"] == before == "run_placeholder"
    assert fixture["source"]["documentId"] == "doc_placeholder"


def test_run_is_queued_then_running_then_completed(client, crva_id, monkeypatch):
    monkeypatch.setenv("CRVA_MOCK_STEP_SECONDS", "10")
    now = [100.0]
    store.now = lambda: now[0]
    run_id = run_of(client, crva_id)
    seen = []
    for t in (100.0, 115.0, 131.0):
        now[0] = t
        run = client.get(f"/extraction-runs/{run_id}").json()
        seen.append((run["status"], run["resultRef"], run["counts"]))
    assert [s[0] for s in seen] == ["queued", "running", "completed"]
    assert seen[0][1] is None and seen[0][2] is None
    assert seen[2][1] is not None


def test_result_is_409_while_running(client, crva_id, monkeypatch):
    monkeypatch.setenv("CRVA_MOCK_STEP_SECONDS", "60")
    run_id = run_of(client, crva_id)
    r = client.get(f"/extraction-runs/{run_id}/result")
    assert r.status_code == 409 and r.json()["detail"]


def test_failed_scenario_sticks_to_run(client, crva_id):
    run_id = run_of(client, crva_id, headers={"X-Mock-Scenario": "failed"})
    run = client.get(f"/extraction-runs/{run_id}").json()
    assert run["status"] == "failed"
    assert run["error"] == "Mock extraction failed (scenario: failed)."
    assert run["resultRef"] is None
    result = client.get(f"/extraction-runs/{run_id}/result")
    assert result.status_code == 409
    assert result.json()["detail"] == run["error"]


def test_no_evidence_scenario_has_no_observations(client, crva_id):
    run_id = run_of(client, crva_id, headers={"X-Mock-Scenario": "no_evidence"})
    result = client.get(f"/extraction-runs/{run_id}/result").json()
    assert result["observations"] == [] and result["evidence"] == []
    assert [f["state"] for f in result["coverage"]["fields"]] == [
        "not_found_in_scope"
    ] * 12
    assert {f["fieldId"] for f in result["coverage"]["fields"]} == FIELD_IDS
    run = client.get(f"/extraction-runs/{run_id}").json()
    assert run["counts"] == {"candidates": 0, "verified": 0, "needsReview": 0}
    assert run["reviewRequired"] is False


def test_unknown_run_is_404(client):
    assert client.get("/extraction-runs/nope").status_code == 404
    assert client.get("/extraction-runs/nope/result").status_code == 404
