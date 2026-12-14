from app.mock.fixtures.loader import load_fixture

STEPS = [
    "a1",
    "a21",
    "a22",
    "a23",
    "a24",
    "a25",
    "b11",
    "b12",
    "b21",
    "b22",
    "c11",
    "c12",
    "c13",
    "c21",
    "c22",
    "c23",
    "d1",
    "e1",
    "e2",
]
FIELD_IDS = {
    "A1.1",
    "A1.2a",
    "A2.1a",
    "A2.1b",
    "A2.4a",
    "A2.5a",
    "B1.2a",
    "C1.1a",
    "C1.2a",
    "D1.1a",
    "D1.2a",
    "E1.1a",
}
NEW_CRVA = {
    "cityId": "city-1",
    "title": "Riverton CRVA",
    "mode": "clima",
    "aiConsent": True,
}


def test_create_list_get_patch_delete(client):
    created = client.post("/crva", json=NEW_CRVA)
    assert created.status_code == 201
    crva_id = created.json()["id"]
    assert [c["id"] for c in client.get("/crva").json()] == [crva_id]
    assert client.get(f"/crva/{crva_id}").json()["title"] == "Riverton CRVA"
    patched = client.patch(f"/crva/{crva_id}", json={"resumeStep": "b12"})
    assert patched.json()["resumeStep"] == "b12"
    assert patched.json()["title"] == "Riverton CRVA"
    assert client.delete(f"/crva/{crva_id}").status_code == 204
    assert client.get(f"/crva/{crva_id}").status_code == 404


def test_new_crva_defaults(client):
    body = client.post("/crva", json=NEW_CRVA).json()
    assert body["status"] == "draft"
    assert body["mode"] == "clima"
    assert body["aiConsent"] is True
    assert body["partProgress"] == {"A": 0, "B": 0, "C": 0, "D": 0, "E": 0}
    assert body["resumeStep"] is None
    assert body["cityId"] == "city-1"
    assert body["createdAt"]


def test_create_uses_city_header_not_body(client):
    body = client.post("/crva", json={**NEW_CRVA, "cityId": "city-9"}).json()
    assert body["cityId"] == "city-1"


def test_patch_title_and_clear_resume_step(client, crva_id):
    client.patch(f"/crva/{crva_id}", json={"resumeStep": "c11"})
    body = client.patch(
        f"/crva/{crva_id}", json={"title": "Renamed", "resumeStep": None}
    ).json()
    assert body["title"] == "Renamed"
    assert body["resumeStep"] is None


def test_patch_rejects_unknown_step(client, crva_id):
    assert (
        client.patch(f"/crva/{crva_id}", json={"resumeStep": "z9"}).status_code == 422
    )


def test_patch_cannot_set_status(client, crva_id):
    r = client.patch(f"/crva/{crva_id}", json={"status": "ready_to_report"})
    assert r.status_code == 422
    assert client.get(f"/crva/{crva_id}").json()["status"] == "draft"


ANSWER = {"value": "x", "origin": "user", "edited": False, "confirmed": True}
DRAFT = {"value": "d", "origin": "aiDraft", "edited": False, "confirmed": False}


def test_generate_then_ready_to_report(client, crva_id):
    assert client.post(f"/crva/{crva_id}/ready-to-report").status_code == 409
    assert client.get(f"/crva/{crva_id}/versions").json() == []
    first = client.post(f"/crva/{crva_id}/generate").json()
    assert first["version"] == 1 and first["readyAt"] is None
    assert "reference" not in first and "submittedAt" not in first
    assert client.post(f"/crva/{crva_id}/generate").json()["version"] == 2
    assert client.get(f"/crva/{crva_id}").json()["status"] == "generated"
    r = client.post(f"/crva/{crva_id}/ready-to-report")
    assert r.status_code == 200
    ready = r.json()
    assert set(ready) == {"version", "readyAt"}
    assert ready["version"] == 2 and ready["readyAt"]
    assert client.get(f"/crva/{crva_id}").json()["status"] == "ready_to_report"
    history = client.get(f"/crva/{crva_id}/versions").json()
    assert [v["version"] for v in history] == [2, 1]
    assert history[0]["readyAt"] == ready["readyAt"]
    assert history[1]["readyAt"] is None


def test_ready_to_report_cannot_generate_again(client, crva_id):
    client.post(f"/crva/{crva_id}/generate")
    client.post(f"/crva/{crva_id}/ready-to-report")
    assert client.post(f"/crva/{crva_id}/generate").status_code == 409
    assert client.post(f"/crva/{crva_id}/ready-to-report").status_code == 409


def test_submit_route_is_gone(client, crva_id):
    client.post(f"/crva/{crva_id}/generate")
    assert client.post(f"/crva/{crva_id}/submit").status_code in (404, 405)


def test_delete_only_in_draft(client, crva_id):
    client.post(f"/crva/{crva_id}/generate")
    r = client.delete(f"/crva/{crva_id}")
    assert r.status_code == 409
    assert "draft" in r.json()["detail"]
    client.post(f"/crva/{crva_id}/ready-to-report")
    assert client.delete(f"/crva/{crva_id}").status_code == 409
    assert client.get(f"/crva/{crva_id}").status_code == 200


def test_generate_allows_missing_and_lists_unconfirmed(client, crva_id):
    client.put(
        f"/crva/{crva_id}/answers?step=a1",
        json={
            "a1.riverton_city.description": ANSWER,
            "a1.riverton_city.boundary": DRAFT,
        },
    )
    version = client.post(f"/crva/{crva_id}/generate").json()
    assert version["unconfirmed"] == ["a1.riverton_city.boundary"]


def test_a_version_is_frozen(client, crva_id):
    key = "a1.riverton_city.description"
    client.put(f"/crva/{crva_id}/answers?step=a1", json={key: ANSWER})
    client.post(f"/crva/{crva_id}/generate")
    client.put(f"/crva/{crva_id}/answers?step=a1", json={key: {**ANSWER, "value": "y"}})
    bundle = client.get(f"/crva/{crva_id}/versions/1").json()
    assert bundle["answers"][key]["value"] == "x"
    assert bundle["crva"]["status"] == "generated"
    assert bundle["keyRisks"] == [] and bundle["priorityRiskIds"] == []
    assert bundle["terms"] == {"mappings": [], "confirmed": False}
    assert client.get(f"/crva/{crva_id}/versions/2").status_code == 404
    assert client.get(f"/crva/{crva_id}/versions/0").status_code == 404


def test_generate_and_ready_to_report_belong_to_the_city(raw_client, crva_id):
    other = {"Authorization": "Bearer t", "X-City-Id": "city-2"}
    for action in ("generate", "ready-to-report"):
        r = raw_client.post(f"/crva/{crva_id}/{action}", headers=other)
        assert r.status_code == 404, action
    for path in ("versions", "versions/1"):
        r = raw_client.get(f"/crva/{crva_id}/{path}", headers=other)
        assert r.status_code == 404, path


def test_create_rejects_unknown_mode(client):
    assert client.post("/crva", json={**NEW_CRVA, "mode": "auto"}).status_code == 422


def test_unknown_crva_is_404(client):
    assert client.get("/crva/nope").status_code == 404
    assert client.patch("/crva/nope", json={"title": "x"}).status_code == 404
    assert client.delete("/crva/nope").status_code == 404


def test_other_city_gets_404(client, crva_id):
    other = {"X-City-Id": "city-2"}
    assert client.get(f"/crva/{crva_id}", headers=other).status_code == 404
    assert client.delete(f"/crva/{crva_id}", headers=other).status_code == 404
    assert client.get("/crva", headers=other).json() == []


def test_missing_bearer_is_401(raw_client):
    assert raw_client.get("/crva", headers={"X-City-Id": "city-1"}).status_code == 401
    assert (
        raw_client.get("/crva/taxonomy", headers={"X-City-Id": "city-1"}).status_code
        == 401
    )


def test_missing_city_header_is_422(raw_client):
    assert (
        raw_client.get("/crva", headers={"Authorization": "Bearer x"}).status_code
        == 422
    )


def test_taxonomy_has_13_essential_sources(client):
    taxonomy = client.get("/crva/taxonomy").json()
    assert len(taxonomy["essentialSources"]) == 13
    assert taxonomy["essentialSources"][0]["n"] == 1
    assert taxonomy["essentialSources"][0]["usualNames"]


def test_taxonomy_areas_and_licences_carry_checks(client):
    taxonomy = client.get("/crva/taxonomy").json()
    scopes = {a["id"]: a["scope"] for a in taxonomy["areas"]}
    assert scopes["riverton_city"] == "city"
    assert scopes["meridia"] == "wider"
    shareable = {lic["id"]: lic["shareable"] for lic in taxonomy["licences"]}
    assert shareable == {"public": True, "open_cc_by": True, "internal": False}


def test_suggestion_fixture_covers_19_steps():
    assert list(load_fixture("suggestions")) == STEPS


def _taxonomy_ids():
    ids = set()
    for values in load_fixture("taxonomy").values():
        for item in values:
            if "id" in item:
                ids.add(item["id"])
            ids.update(sub["id"] for sub in item.get("subSectors", []))
    return ids


def _proposed_list_ids():
    """Ids of the key risks and factors Clima proposes: E1, E2 and D1 keys use them."""
    s = load_fixture("suggestions")
    return {i["value"]["id"] for i in s["e1"] + s["d1"] if i["kind"] == "listItem"}


def test_suggestion_keys_use_taxonomy_entity_ids():
    ids = _taxonomy_ids() | _proposed_list_ids()
    for step, items in load_fixture("suggestions").items():
        assert items, step
        for item in items:
            first, *entities, _field = item["key"].split(".")
            assert first == step, item["key"]
            assert entities, item["key"]
            assert set(entities) <= ids, item["key"]


def test_suggestion_items_have_the_contract_shape():
    citation_keys = {
        "kind",
        "documentId",
        "documentVersion",
        "evidenceId",
        "page",
        "pageEnd",
        "quote",
        "label",
    }
    for items in load_fixture("suggestions").values():
        for item in items:
            assert set(item) == {"key", "kind", "value", "citation", "noEvidence"}
            assert item["kind"] in {"field", "listItem", "evidence"}
            if item["noEvidence"]:
                assert item["value"] is None and item["citation"] is None
                continue
            citation = item["citation"]
            assert set(citation) == citation_keys
            assert citation["kind"] in {"document", "provided", "answer"}
            assert citation["label"]
            assert citation["documentId"] is None


def test_field_and_evidence_keys_are_unique_per_kind():
    for items in load_fixture("suggestions").values():
        seen = set()
        for item in items:
            if item["kind"] == "listItem":
                continue
            assert (item["key"], item["kind"]) not in seen, item["key"]
            seen.add((item["key"], item["kind"]))


def test_uploads_coverage_and_terms_fixtures():
    taxonomy = load_fixture("taxonomy")
    uploads = load_fixture("uploads")
    assert len(uploads) == 6
    files = {u["file"] for u in uploads}
    areas = {a["id"] for a in taxonomy["areas"]}
    licences = {lic["id"] for lic in taxonomy["licences"]}
    for upload in uploads:
        assert upload["details"]["area"] in areas
        assert upload["details"]["licence"] in licences
        assert {f["n"] for f in upload["found"]} <= set(upload["details"]["covers"])
    coverage = load_fixture("coverage")
    assert [row["n"] for row in coverage] == list(range(1, 14))
    for row in coverage:
        assert set(row["matchedDocs"]) | set(row["notFoundIn"]) <= files
    ipcc = {t["id"] for t in taxonomy["ipccTerms"]}
    for row in load_fixture("terms"):
        assert row["status"] in {"ok", "choose"}
        assert (row["ipccTerm"] is None) == (row["status"] == "choose")
        assert {row["ipccTerm"], *row.get("choices", [])} - {None} <= ipcc


def test_extraction_fixture_is_a_3504_checked_result():
    result = load_fixture("extraction")
    assert result["contractVersion"] == "1"
    assert result["adapter"] == {"id": "crva.risk_fields", "version": "0.1.0"}
    observed = {o["fieldId"] for o in result["observations"]}
    states = {f["fieldId"]: f["state"] for f in result["coverage"]["fields"]}
    assert set(states) == FIELD_IDS
    assert {f for f, s in states.items() if s == "found"} == observed
    evidence_ids = {e["id"] for e in result["evidence"]}
    assert {o["claimEvidence"]["value"] for o in result["observations"]} == (
        evidence_ids
    )
    statuses = [o["verification"]["status"] for o in result["observations"]]
    assert statuses.count("needs_review") == 1
    assert result["issues"]
