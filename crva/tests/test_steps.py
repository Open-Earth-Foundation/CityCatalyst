import pytest

from app.contract.steps import STEPS

ANSWER = {"value": "high", "origin": "user", "edited": True, "sourceLink": None}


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
    b22 = {"b22.extreme_heat.timescale": {**ANSWER, "value": "2040s"}}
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
        "hazardId": "extreme_heat",
        "sectorOrGroupId": "older_people",
        "expertNote": None,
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
