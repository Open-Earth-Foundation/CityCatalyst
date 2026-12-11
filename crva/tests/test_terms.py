from app.mock.fixtures.loader import load_fixture
from tests.conftest import upload

CAP = ("climate_action_plan_2020.pdf", b"%PDF-1.4", "application/pdf")


def test_terms_map_returns_choose_and_ok(client, crva_id):
    r = client.post("/terms/map", json={"crvaId": crva_id})
    assert r.status_code == 200
    rows = r.json()
    assert {row["status"] for row in rows} == {"ok", "choose"}
    first = rows[0]
    assert set(first) == {"term", "where", "ipccTerm", "kind", "status", "choices"}
    assert set(first["where"]) == {"documentId", "page"}
    assert all(row["where"]["documentId"] is None for row in rows)
    assert next(r for r in rows if r["status"] == "choose")["ipccTerm"] is None


def test_terms_map_links_uploaded_document(client, crva_id):
    doc = upload(client, crva_id, file=CAP)
    rows = client.post("/terms/map", json={"crvaId": crva_id}).json()
    threat = next(r for r in rows if r["term"] == "Threat level")
    assert threat["where"] == {"documentId": doc["document"]["documentId"], "page": 12}


def test_terms_map_other_city_is_404(raw_client, crva_id):
    r = raw_client.post(
        "/terms/map",
        json={"crvaId": crva_id},
        headers={"Authorization": "Bearer t", "X-City-Id": "city-2"},
    )
    assert r.status_code == 404
    assert raw_client.post("/terms/map", json={"crvaId": crva_id}).status_code == 401


def test_terms_save_returns_body(client, crva_id):
    rows = client.post("/terms/map", json={"crvaId": crva_id}).json()
    body = {"mappings": rows, "confirmed": True}
    r = client.put(f"/crva/{crva_id}/terms", json=body)
    assert r.status_code == 200 and r.json() == body


def test_choose_rows_carry_ipcc_choices(client, crva_id):
    rows = client.post("/terms/map", json={"crvaId": crva_id}).json()
    ipcc = {t["id"] for t in load_fixture("taxonomy")["ipccTerms"]}
    for row in rows:
        if row["status"] == "choose":
            assert row["choices"] and set(row["choices"]) <= ipcc
        else:
            assert row["choices"] is None


def test_terms_read_back(client, crva_id):
    assert client.get(f"/crva/{crva_id}/terms").json() == {
        "mappings": [],
        "confirmed": False,
    }
    rows = client.post("/terms/map", json={"crvaId": crva_id}).json()
    body = {"mappings": rows, "confirmed": True}
    client.put(f"/crva/{crva_id}/terms", json=body)
    assert client.get(f"/crva/{crva_id}/terms").json() == body
