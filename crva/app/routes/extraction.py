"""Extraction routes: poll a run and read its checked result."""

from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from app.contract.extraction import ExtractionResult, ExtractionRun
from app.deps import city_id, require_bearer
from app.mock.fixtures.loader import extraction_for
from app.mock.scenarios import (
    Scenario,
    run_status,
    scenario,
    simulate_latency,
    step_seconds,
)
from app.mock.store import store

FIELD_IDS = (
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
)
FAILED_MESSAGE = "Mock extraction failed (scenario: failed)."

router = APIRouter(
    tags=["extraction"], dependencies=[Depends(require_bearer), Depends(city_id)]
)


def current_status(run: dict) -> str:
    """Status of a run now, from its stored scenario and upload time."""
    sc = run["scenario"]
    return run_status(store.now() - run["created_at"], step_seconds(sc), sc)


def run_error(run: dict) -> str | None:
    return FAILED_MESSAGE if current_status(run) == "failed" else None


def build_result(run: dict) -> dict[str, Any]:
    """The checked result for a run: the fixture for its file name, or an empty one."""
    result = extraction_for(store.documents[run["document_id"]]["file"])
    result["runId"] = run["run_id"]
    result["source"] = {"documentId": run["document_id"], "version": run["version"]}
    if run["scenario"] == "no_evidence":
        result["observations"] = []
        result["evidence"] = []
        result["issues"] = []
        result["coverage"]["pagesRead"] = []
        result["coverage"]["fields"] = [
            {"fieldId": f, "state": "not_found_in_scope"} for f in FIELD_IDS
        ]
        result["qualityStatus"] = "ok"
    return result


def build_run(run: dict) -> dict[str, Any]:
    """The run payload; counts and coverage appear once the run is completed."""
    status = current_status(run)
    payload: dict[str, Any] = {
        "run_id": run["run_id"],
        "source": {"document_id": run["document_id"], "version": run["version"]},
        "adapter": run["adapter"],
        "status": status,
        "error": run_error(run),
        "result_ref": None,
        "review_required": False,
        "counts": None,
        "coverage": None,
    }
    if status != "completed":
        return payload
    result = build_result(run)
    observations = result["observations"]
    verified = [o for o in observations if o["verification"]["status"] == "verified"]
    verified_evidence = {o["claimEvidence"]["value"] for o in verified}
    payload.update(
        result_ref=f"extraction-result:{run['run_id']}",
        review_required=len(verified) < len(observations),
        counts={
            "candidates": len(observations),
            "verified": len(verified),
            "needs_review": len(observations) - len(verified),
        },
        coverage={
            "requested_scope": result["coverage"]["requestedScope"],
            "document_pages": result["coverage"]["documentPages"],
            "model_reported_reviewed": result["coverage"]["documentPages"],
            "pages_with_verified_evidence": len(
                {e["page"] for e in result["evidence"] if e["id"] in verified_evidence}
            ),
        },
    )
    return payload


def get_owned_run(run_id: str, city: str) -> dict:
    """Return the stored run, or raise 404 if it is unknown or another city's."""
    run = store.runs.get(run_id)
    document = store.documents.get(run["document_id"]) if run else None
    crva = store.crvas.get(document["crva_id"]) if document else None
    if crva is None or crva["city_id"] != city:
        raise HTTPException(status_code=404, detail="Extraction run not found")
    return run


@router.get("/extraction-runs/{run_id}", response_model=ExtractionRun)
async def get_run(
    run_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> dict:
    await simulate_latency(sc)
    return build_run(get_owned_run(run_id, city))


@router.get("/extraction-runs/{run_id}/result", response_model=ExtractionResult)
async def get_result(
    run_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> dict:
    await simulate_latency(sc)
    run = get_owned_run(run_id, city)
    status = current_status(run)
    if status == "failed":
        raise HTTPException(status_code=409, detail=run_error(run))
    if status != "completed":
        raise HTTPException(
            status_code=409, detail=f"Extraction run is {status}, not completed"
        )
    return build_result(run)
