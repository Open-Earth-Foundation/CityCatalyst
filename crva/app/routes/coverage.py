"""Coverage routes: validate uploaded documents against the 13 essential sources."""

from copy import deepcopy

from fastapi import APIRouter, Depends

from app.contract.coverage import SourceCoverage, SourceRequest, ValidationAccepted
from app.deps import city_id, require_bearer
from app.mock.fixtures.loader import load_fixture
from app.mock.scenarios import (
    Scenario,
    run_status,
    scenario,
    simulate_latency,
    step_seconds,
)
from app.mock.store import store
from app.routes.assessment import get_owned_crva

router = APIRouter(
    tags=["coverage"], dependencies=[Depends(require_bearer), Depends(city_id)]
)


def coverage_state(crva_id: str) -> dict:
    """The CRVA's validation state, created idle on first use."""
    return store.coverage.setdefault(
        crva_id, {"started_at": None, "scenario": "happy", "requested": set()}
    )


def reset_validation(crva_id: str) -> None:
    """Return the CRVA's validation to idle, keeping its source requests."""
    if crva_id in store.coverage:
        store.coverage[crva_id]["started_at"] = None


def validation_status(state: dict) -> str:
    """idle, running or completed, computed once from the validate call's age."""
    if state["started_at"] is None:
        return "idle"
    elapsed = store.now() - state["started_at"]
    status = run_status(elapsed, step_seconds(state["scenario"]), state["scenario"])
    return "completed" if status in ("completed", "failed") else "running"


def build_coverage(crva_id: str) -> dict:
    """The checklist as it stands now."""
    state = coverage_state(crva_id)
    validation = validation_status(state)
    file_ids = {
        d["file"]: d["document_id"]
        for d in store.documents.values()
        if d["crva_id"] == crva_id
    }
    results = {r["n"]: r for r in load_fixture("coverage")}
    rows = []
    for source in load_fixture("taxonomy")["essentialSources"]:
        result = deepcopy(results[source["n"]])
        if source["n"] in state["requested"]:
            status = "requested"
        elif validation == "completed" or result["status"] == "provided":
            status = result["status"]
        else:
            status = "pending"
        rows.append(
            {
                "n": source["n"],
                "name": source["name"],
                "usual_names": source["usualNames"],
                "helper": source["helper"],
                "status": status,
                "matched_docs": [file_ids.get(f, f) for f in result["matchedDocs"]],
                "not_found_in": [file_ids.get(f, f) for f in result["notFoundIn"]],
            }
        )
    covered = sum(r["status"] in ("covered", "provided") for r in rows)
    return {
        "rows": rows,
        "covered": covered,
        "total": len(rows),
        "validation": validation,
    }


@router.post(
    "/crva/{crva_id}/source-coverage/validate",
    response_model=ValidationAccepted,
    status_code=202,
)
async def validate_coverage(
    crva_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> dict:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    state = coverage_state(crva_id)
    state["started_at"] = store.now()
    state["scenario"] = sc
    return {"status": "running"}


@router.get("/crva/{crva_id}/source-coverage", response_model=SourceCoverage)
async def get_coverage(
    crva_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> dict:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    return build_coverage(crva_id)


@router.post(
    "/crva/{crva_id}/source-requests", response_model=SourceRequest, status_code=201
)
async def create_source_request(
    crva_id: str,
    body: SourceRequest,
    city: str = Depends(city_id),
    sc: Scenario = Depends(scenario),
) -> SourceRequest:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    coverage_state(crva_id)["requested"].add(body.core_source)
    return body
