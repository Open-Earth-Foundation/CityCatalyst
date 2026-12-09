import pytest

from app.contract.steps import STEPS

ANSWER = {
    "value": "high",
    "origin": "user",
    "edited": True,
    "confirmed": True,
    "sourceLink": None,
}


def test_steps_are_the_19_prototype_steps():
    assert len(STEPS) == 19
    assert STEPS[0] == "a1" and STEPS[-1] == "e2"


@pytest.mark.parametrize("step", STEPS)
def test_suggestions_for_each_step(client, crva_id, step):
    r = client.get(f"/crva/{crva_id}/suggestions", params={"step": step})
    assert r.status_code == 200
    body = r.json()
    assert body["step"] == step and body["items"]
    assert {"key", "kind", "value", "citation", "noEvidence"} <= set(body["items"][0])


def test_unknown_step_is_422(client, crva_id):
    for path in ("suggestions", "answers"):
        r = client.get(f"/crva/{crva_id}/{path}", params={"step": "z9"})
        assert r.status_code == 422


def test_suggestions_do_not_leak_mutation(client, crva_id):
    first = client.get(f"/crva/{crva_id}/suggestions", params={"step": "a1"}).json()
    again = client.get(f"/crva/{crva_id}/suggestions", params={"step": "a1"}).json()
    assert first == again


def test_no_evidence_scenario_suggestions(client, crva_id):
    r = client.get(
        f"/crva/{crva_id}/suggestions",
        params={"step": "b12"},
        headers={"X-Mock-Scenario": "no_evidence"},
    )
    items = r.json()["items"]
    assert items
    assert all(
        i["noEvidence"] and i["value"] is None and i["citation"] is None for i in items
    )
    normal = client.get(f"/crva/{crva_id}/suggestions", params={"step": "b12"})
    assert any(not i["noEvidence"] for i in normal.json()["items"])


def test_answers_empty_then_put_merges_and_get_returns(client, crva_id):
    url = f"/crva/{crva_id}/answers"
    assert client.get(url, params={"step": "b12"}).json() == {}
    one = {"b12.extreme_heat.likelihood": ANSWER}
    two = {"b12.river_flood.likelihood": {**ANSWER, "value": "low"}}
    assert client.put(url, params={"step": "b12"}, json=one).json() == one
    merged = client.put(url, params={"step": "b12"}, json=two).json()
    assert set(merged) == set(one) | set(two)
    assert client.get(url, params={"step": "b12"}).json() == merged
    assert client.get(url, params={"step": "a1"}).json() == {}


def test_answers_without_step_return_every_step(client, crva_id):
    url = f"/crva/{crva_id}/answers"
    assert client.get(url).json() == {}
    a1 = {"a1.riverton_city.description": ANSWER}
    b22 = {"b22.medium.extreme_heat.timescale": {**ANSWER, "value": "2040s"}}
    client.put(url, params={"step": "a1"}, json=a1)
    client.put(url, params={"step": "b22"}, json=b22)
    assert client.get(url).json() == {**a1, **b22}


def test_put_answers_still_needs_a_step(client, crva_id):
    r = client.put(f"/crva/{crva_id}/answers", json={"a1.x.y": ANSWER})
    assert r.status_code == 422


def test_answer_key_from_other_step_is_422(client, crva_id):
    r = client.put(
        f"/crva/{crva_id}/answers",
        params={"step": "a1"},
        json={"b12.extreme_heat.likelihood": ANSWER},
    )
    assert r.status_code == 422


def test_answer_origin_is_validated(client, crva_id):
    r = client.put(
        f"/crva/{crva_id}/answers",
        params={"step": "a1"},
        json={"a1.x.y": {**ANSWER, "origin": "robot"}},
    )
    assert r.status_code == 422


def level_url(crva_id, key="b12.extreme_heat.likelihood"):
    return f"/crva/{crva_id}/levels/{key}"


def test_level_put_returns_body(client, crva_id):
    body = {"value": "high", "naReason": None, "reason": "Hot", "confidence": "low"}
    r = client.put(level_url(crva_id), json=body)
    assert r.status_code == 200 and r.json() == body
    assert (
        client.put(level_url(crva_id), json={"value": "dont_know"}).status_code == 200
    )


def test_level_na_requires_reason(client, crva_id):
    assert client.put(level_url(crva_id), json={"value": "N/A"}).status_code == 422
    assert (
        client.put(
            level_url(crva_id), json={"value": "N/A", "naReason": ""}
        ).status_code
        == 422
    )
    ok = client.put(level_url(crva_id), json={"value": "N/A", "naReason": "Not here"})
    assert ok.status_code == 200


def test_level_value_and_key_are_validated(client, crva_id):
    assert client.put(level_url(crva_id), json={"value": "huge"}).status_code == 422
    assert (
        client.put(level_url(crva_id, "zz.a.b"), json={"value": "low"}).status_code
        == 422
    )
    assert (
        client.put(level_url(crva_id, "b12x.a.b"), json={"value": "low"}).status_code
        == 422
    )
    assert (
        client.put(
            level_url(crva_id), json={"value": "low", "confidence": "certain"}
        ).status_code
        == 422
    )


def risk(i):
    return {
        "id": f"r{i}",
        "name": f"Risk {i}",
        "hazardId": "extreme_heat",
        "sectorIds": [],
        "groupIds": ["older_people"],
        "basisCells": [],
        "expertNote": None,
        "cascading": False,
        "linkedRiskIds": [],
    }


def test_key_risks_replace(client, crva_id):
    url = f"/crva/{crva_id}/key-risks"
    assert client.put(url, json=[risk(1), risk(2)]).json() == [risk(1), risk(2)]
    assert client.put(url, json=[risk(3)]).json() == [risk(3)]


def test_priority_risks_rules(client, crva_id):
    client.put(f"/crva/{crva_id}/key-risks", json=[risk(i) for i in range(6)])
    url = f"/crva/{crva_id}/priority-risks"
    assert client.put(url, json={"ids": ["r0", "r1", "r2", "r3"]}).status_code == 422
    assert (
        client.put(url, json={"ids": ["r0", "r1", "r2", "r3", "nope"]}).status_code
        == 422
    )
    ids = ["r5", "r0", "r1", "r2", "r3"]
    r = client.put(url, json={"ids": ids})
    assert r.status_code == 200 and r.json() == {"ids": ids}


def test_levels_read_back_by_step(client, crva_id):
    url = f"/crva/{crva_id}/levels"
    assert client.get(url).json() == {}
    assert client.get(url, params={"step": "b12"}).json() == {}
    heat = {"value": "high", "naReason": None, "reason": "Hot", "confidence": "low"}
    flood = {"value": "N/A", "naReason": "Not here", "reason": None, "confidence": None}
    a1 = {"value": "low", "naReason": None, "reason": None, "confidence": None}
    client.put(level_url(crva_id), json=heat)
    client.put(level_url(crva_id, "b12.river_flood.likelihood"), json=flood)
    client.put(level_url(crva_id, "b11.x.y"), json=a1)
    b12 = {
        "b12.extreme_heat.likelihood": heat,
        "b12.river_flood.likelihood": flood,
    }
    assert client.get(url, params={"step": "b12"}).json() == b12
    assert client.get(url, params={"step": "b11"}).json() == {"b11.x.y": a1}
    assert client.get(url).json() == {**b12, "b11.x.y": a1}
    assert client.get(url, params={"step": "z9"}).status_code == 422


def test_key_and_priority_risks_read_back(client, crva_id):
    key_url = f"/crva/{crva_id}/key-risks"
    prio_url = f"/crva/{crva_id}/priority-risks"
    assert client.get(key_url).json() == []
    assert client.get(prio_url).json() == {"ids": []}
    risks = [risk(i) for i in range(6)]
    client.put(key_url, json=risks)
    ids = ["r5", "r0", "r1", "r2", "r3"]
    client.put(prio_url, json={"ids": ids})
    assert client.get(key_url).json() == risks
    assert client.get(prio_url).json() == {"ids": ids}


def test_priority_risks_reject_duplicate_ids(client, crva_id):
    client.put(f"/crva/{crva_id}/key-risks", json=[risk(i) for i in range(6)])
    r = client.put(
        f"/crva/{crva_id}/priority-risks", json={"ids": ["r0", "r1", "r2", "r3", "r3"]}
    )
    assert r.status_code == 422
    assert client.get(f"/crva/{crva_id}/priority-risks").json() == {"ids": []}


def test_replacing_key_risks_drops_stale_priority_ids(client, crva_id):
    key_url = f"/crva/{crva_id}/key-risks"
    prio_url = f"/crva/{crva_id}/priority-risks"
    client.put(key_url, json=[risk(i) for i in range(6)])
    client.put(prio_url, json={"ids": ["r0", "r1", "r2", "r3", "r4"]})
    client.put(key_url, json=[risk(i) for i in (0, 1, 2, 5)])
    assert client.get(prio_url).json() == {"ids": ["r0", "r1", "r2"]}
    client.put(key_url, json=[])
    assert client.get(prio_url).json() == {"ids": []}


def test_ownership_auth_and_cascade(client, raw_client, crva_id):
    other = {"Authorization": "Bearer t", "X-City-Id": "city-2"}
    for method, path, kwargs in (
        ("get", "suggestions", {"params": {"step": "a1"}}),
        ("get", "answers", {"params": {"step": "a1"}}),
        ("get", "levels", {}),
        ("get", "key-risks", {}),
        ("get", "priority-risks", {}),
        ("get", "terms", {}),
        ("put", "key-risks", {"json": []}),
        ("put", "terms", {"json": {"mappings": [], "confirmed": True}}),
    ):
        r = getattr(raw_client, method)(
            f"/crva/{crva_id}/{path}", headers=other, **kwargs
        )
        assert r.status_code == 404, path
    assert raw_client.get(f"/crva/{crva_id}/answers?step=a1").status_code == 401
    client.put(
        f"/crva/{crva_id}/answers",
        params={"step": "a1"},
        json={"a1.x.y": ANSWER},
    )
    client.put(level_url(crva_id), json={"value": "low"})
    client.put(f"/crva/{crva_id}/key-risks", json=[risk(1)])
    client.put(f"/crva/{crva_id}/terms", json={"mappings": [], "confirmed": True})
    client.delete(f"/crva/{crva_id}")
    from app.mock.store import store

    for name in ("answers", "levels", "risks", "terms"):
        assert crva_id not in getattr(store, name)
        assert not any(crva_id in str(k) for k in getattr(store, name))


def test_two_hazards_on_one_group_are_two_key_risks(client, crva_id):
    url = f"/crva/{crva_id}/key-risks"
    river = {**risk(1), "hazardId": "river_flood"}
    pluvial = {**risk(2), "hazardId": "pluvial_flood"}
    assert client.put(url, json=[river, pluvial]).json() == [river, pluvial]


@pytest.mark.parametrize(
    "risks",
    [
        [{**risk(1), "hazardId": ""}],
        [{k: v for k, v in risk(1).items() if k != "hazardId"}],
        [{**risk(1), "hazardId": ["river_flood", "pluvial_flood"]}],
        [{**risk(1), "hazardId": "meteor"}],
        [risk(1), risk(1)],
    ],
    ids=["empty-hazard", "no-hazard", "hazard-list", "unknown-hazard", "duplicate-id"],
)
def test_bad_key_risks_are_422(client, crva_id, risks):
    assert client.put(f"/crva/{crva_id}/key-risks", json=risks).status_code == 422


def factor(i, effect="helps"):
    return {
        "id": f"f{i}",
        "name": f"Factor {i}",
        "effect": effect,
        "categoryId": "governmental",
        "hazardIds": [],
    }


def test_adaptive_factors_replace_and_read_back(client, crva_id):
    url = f"/crva/{crva_id}/adaptive-factors"
    assert client.get(url).json() == []
    factors = [factor(1), factor(2, "holds")]
    assert client.put(url, json=factors).json() == factors
    assert client.get(url).json() == factors
    assert client.put(url, json=[factor(3)]).json() == [factor(3)]
    strength = {"value": "high", "naReason": None, "reason": None, "confidence": None}
    assert client.put(level_url(crva_id, "d1.f3.strength"), json=strength).json() == (
        strength
    )


@pytest.mark.parametrize(
    "factors",
    [
        [{**factor(1), "categoryId": "weather"}],
        [{**factor(1), "effect": "neutral"}],
        [factor(1), factor(1, "holds")],
    ],
    ids=["unknown-category", "unknown-effect", "duplicate-id"],
)
def test_bad_adaptive_factors_are_422(client, crva_id, factors):
    r = client.put(f"/crva/{crva_id}/adaptive-factors", json=factors)
    assert r.status_code == 422


def test_adaptive_factors_belong_to_the_crva(client, raw_client, crva_id):
    other = {"Authorization": "Bearer t", "X-City-Id": "city-2"}
    url = f"/crva/{crva_id}/adaptive-factors"
    assert raw_client.get(url, headers=other).status_code == 404
    assert raw_client.put(url, json=[], headers=other).status_code == 404
    client.put(url, json=[factor(1)])
    client.delete(f"/crva/{crva_id}")
    from app.mock.store import store

    assert crva_id not in store.risks


def test_fields_list_every_step(client):
    fields = client.get("/crva/fields").json()
    assert {f["step"] for f in fields} == set(STEPS)
    assert all(f["kind"] in {"field", "list", "level"} and f["label"] for f in fields)
    keys = {f["key"]: f["kind"] for f in fields}
    assert keys["d1.{factor}.strength"] == "level"
    assert keys["e1.{keyRisk}.today"] == "level"
    assert keys["b22.{scenario}.{hazard}.timescale"] == "field"
    assert keys["c21.{scenario}.{hazard}.{group}.impact"] == "level"
    assert keys["e1.{keyRisk}.cascading_description"] == "field"
    assert not any(k.endswith("_reason") for k in keys)
    b12 = client.get("/crva/fields", params={"step": "b12"}).json()
    assert b12 and {f["step"] for f in b12} == {"b12"}


def test_proposed_list_items_save_as_they_are(client, crva_id):
    s = client.get(f"/crva/{crva_id}/suggestions", params={"step": "e1"}).json()
    risks = [i["value"] for i in s["items"] if i["kind"] == "listItem"]
    body = [{k: r[k] for k in r} for r in risks]
    assert client.put(f"/crva/{crva_id}/key-risks", json=body).status_code == 200
    s = client.get(f"/crva/{crva_id}/suggestions", params={"step": "d1"}).json()
    factors = [i["value"] for i in s["items"] if i["kind"] == "listItem"]
    body = [{k: f[k] for k in ("id", "name", "effect", "categoryId")} for f in factors]
    assert client.put(f"/crva/{crva_id}/adaptive-factors", json=body).status_code == 200


@pytest.mark.parametrize(
    "answer",
    [
        {**ANSWER, "confirmed": False},
        {**ANSWER, "origin": "aiDraft", "edited": True, "confirmed": False},
    ],
    ids=["user-unconfirmed", "edited-unconfirmed"],
)
def test_written_or_edited_answers_are_confirmed(client, crva_id, answer):
    r = client.put(
        f"/crva/{crva_id}/answers", params={"step": "a1"}, json={"a1.x.y": answer}
    )
    assert r.status_code == 422


@pytest.mark.parametrize("origin", ["aiDraft", "city"])
def test_kept_drafts_and_city_data_start_unconfirmed(client, crva_id, origin):
    kept = {**ANSWER, "origin": origin, "edited": False, "confirmed": False}
    url = f"/crva/{crva_id}/answers"
    client.put(url, params={"step": "a1"}, json={"a1.x.y": kept})
    accepted = {**kept, "confirmed": True}
    client.put(url, params={"step": "a1"}, json={"a1.x.y": accepted})
    assert client.get(url).json() == {"a1.x.y": accepted}


def test_a_key_risk_affects_sectors_and_groups_and_can_cascade(client, crva_id):
    url = f"/crva/{crva_id}/key-risks"
    heat = {
        **risk(1),
        "sectorIds": ["energy", "healthcare"],
        "groupIds": ["older_people"],
        "basisCells": [
            "c11.extreme_heat.older_people.impact",
            "c22.medium.extreme_heat.energy.impact",
        ],
        "cascading": True,
        "linkedRiskIds": ["r2"],
    }
    assert client.put(url, json=[heat, risk(2)]).json() == [heat, risk(2)]


@pytest.mark.parametrize(
    "change",
    [
        {"sectorIds": [], "groupIds": []},
        {"sectorIds": ["mining"]},
        {"groupIds": ["dragons"]},
        {"cascading": True, "linkedRiskIds": ["nope"]},
        {"cascading": True, "linkedRiskIds": ["r1"]},
        {"cascading": False, "linkedRiskIds": ["r2"]},
        {"basisCells": ["b12.extreme_heat.likelihood"]},
    ],
    ids=[
        "affects-nothing",
        "unknown-sector",
        "unknown-group",
        "unknown-link",
        "self-link",
        "link-without-cascading",
        "basis-not-impact",
    ],
)
def test_bad_key_risk_details_are_422(client, crva_id, change):
    r = client.put(f"/crva/{crva_id}/key-risks", json=[{**risk(1), **change}, risk(2)])
    assert r.status_code == 422


def test_a_factor_can_name_its_hazards(client, crva_id):
    url = f"/crva/{crva_id}/adaptive-factors"
    drains = {**factor(1, "holds"), "hazardIds": ["pluvial_flood"]}
    assert client.put(url, json=[drains]).json() == [drains]
    bad = {**drains, "hazardIds": ["meteor"]}
    assert client.put(url, json=[bad]).status_code == 422
