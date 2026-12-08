"""Step routes: suggestions, answers, levels and risks."""

import re
from copy import deepcopy
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query

from app.contract.steps import (
    STEPS,
    AdaptiveFactor,
    Answer,
    KeyRisk,
    LevelSet,
    PriorityRisks,
    SavedPriorityRisks,
    Step,
    Suggestions,
)
from app.deps import city_id, require_bearer
from app.mock.fixtures.loader import load_fixture
from app.mock.scenarios import Scenario, scenario, simulate_latency
from app.mock.store import store
from app.routes.assessment import get_owned_crva

router = APIRouter(
    tags=["steps"], dependencies=[Depends(require_bearer), Depends(city_id)]
)

StepQuery = Annotated[Step, Query()]


def check_key_step(key: str, step: str) -> None:
    """Raise 422 unless the key belongs to the step (`{step}.…`)."""
    if not key.startswith(f"{step}."):
        raise HTTPException(
            status_code=422, detail=f"Key {key!r} does not belong to step {step!r}"
        )


IMPACT_KEY = re.compile(r"^c[12][12]\.[a-z0-9_]+(\.[a-z0-9_]+)+\.impact$")


def check_known(kind: str, ids, known: set[str]) -> None:
    """Raise 422 listing the ids that are not in `known`."""
    unknown = sorted(set(ids) - known)
    if unknown:
        raise HTTPException(status_code=422, detail=f"Unknown {kind} ids: {unknown}")


def check_hazards(ids) -> None:
    check_known("hazard", ids, {h["id"] for h in load_fixture("taxonomy")["hazards"]})


def check_unique_ids(items: list) -> None:
    """Raise 422 when two list items share an id."""
    ids = [i.id for i in items]
    if len(set(ids)) != len(ids):
        raise HTTPException(status_code=422, detail="List item ids must be unique")


@router.get("/crva/{crva_id}/suggestions", response_model=Suggestions)
async def get_suggestions(
    crva_id: str,
    step: StepQuery,
    city: str = Depends(city_id),
    sc: Scenario = Depends(scenario),
) -> dict:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    items = deepcopy(load_fixture("suggestions")[step])
    if sc == "no_evidence":
        for item in items:
            item.update(noEvidence=True, value=None, citation=None)
    return {"step": step, "items": items}


@router.get("/crva/{crva_id}/answers", response_model=dict[str, Answer])
async def get_answers(
    crva_id: str,
    step: Annotated[Step | None, Query()] = None,
    city: str = Depends(city_id),
    sc: Scenario = Depends(scenario),
) -> dict:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    stored = store.answers.get(crva_id, {})
    return {k: v for k, v in stored.items() if step is None or k.startswith(f"{step}.")}


@router.put("/crva/{crva_id}/answers", response_model=dict[str, Answer])
async def put_answers(
    crva_id: str,
    step: StepQuery,
    body: dict[str, Answer],
    city: str = Depends(city_id),
    sc: Scenario = Depends(scenario),
) -> dict:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    for key in body:
        check_key_step(key, step)
    stored = store.answers.setdefault(crva_id, {})
    stored.update(body)
    return {k: v for k, v in stored.items() if k.startswith(f"{step}.")}


@router.get("/crva/{crva_id}/levels", response_model=dict[str, LevelSet])
async def get_levels(
    crva_id: str,
    step: Annotated[Step | None, Query()] = None,
    city: str = Depends(city_id),
    sc: Scenario = Depends(scenario),
) -> dict:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    stored = store.levels.get(crva_id, {})
    return {k: v for k, v in stored.items() if step is None or k.startswith(f"{step}.")}


@router.put("/crva/{crva_id}/levels/{key}", response_model=LevelSet)
async def put_level(
    crva_id: str,
    key: str,
    body: LevelSet,
    city: str = Depends(city_id),
    sc: Scenario = Depends(scenario),
) -> LevelSet:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    if key.split(".", 1)[0] not in STEPS or "." not in key:
        raise HTTPException(status_code=422, detail=f"Key {key!r} has no valid step")
    level_ids = {level["id"] for level in load_fixture("taxonomy")["levels"]}
    if body.value != "N/A" and body.value not in level_ids:
        raise HTTPException(status_code=422, detail=f"Unknown level {body.value!r}")
    store.levels.setdefault(crva_id, {})[key] = body
    return body


@router.get("/crva/{crva_id}/key-risks", response_model=list[KeyRisk])
async def get_key_risks(
    crva_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> list[KeyRisk]:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    return store.risks.get(crva_id, {}).get("key", [])


@router.put("/crva/{crva_id}/key-risks", response_model=list[KeyRisk])
async def put_key_risks(
    crva_id: str,
    body: list[KeyRisk],
    city: str = Depends(city_id),
    sc: Scenario = Depends(scenario),
) -> list[KeyRisk]:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    check_unique_ids(body)
    check_hazards(h for r in body for h in r.hazard_ids)
    taxonomy = load_fixture("taxonomy")
    check_known(
        "sector",
        (i for r in body for i in r.sector_ids),
        {s["id"] for k in taxonomy["keySectors"] for s in k["subSectors"]},
    )
    check_known(
        "group",
        (i for r in body for i in r.group_ids),
        {g["id"] for g in taxonomy["groupOptions"]},
    )
    ids = {r.id for r in body}
    check_known("linked risk", (i for r in body for i in r.linked_risk_ids), ids)
    if any(r.id in r.linked_risk_ids for r in body):
        raise HTTPException(status_code=422, detail="A key risk cannot link to itself")
    bad = [c for r in body for c in r.basis_cells if not IMPACT_KEY.match(c)]
    if bad:
        raise HTTPException(
            status_code=422, detail=f"basisCells must be C impact level keys: {bad}"
        )
    risks = store.risks.setdefault(crva_id, {})
    risks["key"] = body
    priority = risks.get("priority")
    if priority is not None:
        kept = {r.id for r in body}
        risks["priority"] = SavedPriorityRisks(
            ids=[i for i in priority.ids if i in kept]
        )
    return body


@router.get("/crva/{crva_id}/priority-risks", response_model=SavedPriorityRisks)
async def get_priority_risks(
    crva_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> SavedPriorityRisks:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    return store.risks.get(crva_id, {}).get("priority", SavedPriorityRisks(ids=[]))


@router.put("/crva/{crva_id}/priority-risks", response_model=PriorityRisks)
async def put_priority_risks(
    crva_id: str,
    body: PriorityRisks,
    city: str = Depends(city_id),
    sc: Scenario = Depends(scenario),
) -> PriorityRisks:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    risks = store.risks.setdefault(crva_id, {})
    if len(set(body.ids)) != len(body.ids):
        raise HTTPException(status_code=422, detail="Priority risk ids must be unique")
    known = {r.id for r in risks.get("key", [])}
    unknown = [i for i in body.ids if i not in known]
    if unknown:
        raise HTTPException(
            status_code=422, detail=f"Not key risks of this CRVA: {unknown}"
        )
    risks["priority"] = body
    return body


@router.get("/crva/{crva_id}/adaptive-factors", response_model=list[AdaptiveFactor])
async def get_adaptive_factors(
    crva_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> list[AdaptiveFactor]:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    return store.risks.get(crva_id, {}).get("factors", [])


@router.put("/crva/{crva_id}/adaptive-factors", response_model=list[AdaptiveFactor])
async def put_adaptive_factors(
    crva_id: str,
    body: list[AdaptiveFactor],
    city: str = Depends(city_id),
    sc: Scenario = Depends(scenario),
) -> list[AdaptiveFactor]:
    """Replace the D1 list. Levels and answers of a dropped factor stay saved."""
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    check_unique_ids(body)
    check_hazards(h for f in body for h in f.hazard_ids)
    categories = {c["id"] for c in load_fixture("taxonomy")["factorCategories"]}
    unknown = sorted({f.category_id for f in body} - categories)
    if unknown:
        raise HTTPException(
            status_code=422, detail=f"Unknown factor category ids: {unknown}"
        )
    store.risks.setdefault(crva_id, {})["factors"] = body
    return body
