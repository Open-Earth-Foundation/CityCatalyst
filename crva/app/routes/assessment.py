"""Assessment routes: create, list, read, update and delete a city's CRVAs."""

from datetime import UTC, datetime
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Response

from app.contract.assessment import Crva, CrvaCreate, CrvaPatch
from app.deps import city_id, require_bearer
from app.mock.scenarios import Scenario, scenario, simulate_latency
from app.mock.store import store

PARTS = ("A", "B", "C", "D", "E")

router = APIRouter(
    tags=["assessment"], dependencies=[Depends(require_bearer), Depends(city_id)]
)


def get_owned_crva(crva_id: str, city: str) -> dict:
    """Return the stored CRVA, or raise 404 if it is unknown or another city's."""
    crva = store.crvas.get(crva_id)
    if crva is None or crva["city_id"] != city:
        raise HTTPException(status_code=404, detail="CRVA not found")
    return crva


@router.get("/crva", response_model=list[Crva])
async def list_crvas(
    city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> list[dict]:
    await simulate_latency(sc)
    return [c for c in store.crvas.values() if c["city_id"] == city]


@router.post("/crva", response_model=Crva, status_code=201)
async def create_crva(
    body: CrvaCreate, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> dict:
    await simulate_latency(sc)
    crva = {
        **body.model_dump(),
        "id": str(uuid4()),
        "city_id": city,
        "status": "draft",
        "part_progress": dict.fromkeys(PARTS, 0),
        "resume_step": None,
        "created_at": datetime.now(UTC),
    }
    store.crvas[crva["id"]] = crva
    return crva


@router.get("/crva/{crva_id}", response_model=Crva)
async def get_crva(
    crva_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> dict:
    await simulate_latency(sc)
    return get_owned_crva(crva_id, city)


@router.patch("/crva/{crva_id}", response_model=Crva)
async def update_crva(
    crva_id: str,
    body: CrvaPatch,
    city: str = Depends(city_id),
    sc: Scenario = Depends(scenario),
) -> dict:
    await simulate_latency(sc)
    crva = get_owned_crva(crva_id, city)
    changes = body.model_dump(exclude_unset=True)
    if changes.get("title", "") is None:
        del changes["title"]
    crva.update(changes)
    return crva


@router.delete("/crva/{crva_id}", status_code=204)
async def delete_crva(
    crva_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> Response:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    store.delete_crva(crva_id)
    return Response(status_code=204)


@router.post("/crva/{crva_id}/generate", response_model=Crva)
async def generate_crva(
    crva_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> dict:
    """Build the results: `draft` or `generated` becomes `generated`.

    The real service refuses with 409 while a Core answer is missing or not
    confirmed; the mock does not check completeness.
    """
    await simulate_latency(sc)
    crva = get_owned_crva(crva_id, city)
    if crva["status"] == "submitted":
        raise HTTPException(status_code=409, detail="CRVA is already submitted")
    crva["status"] = "generated"
    return crva


@router.post("/crva/{crva_id}/submit", response_model=Crva)
async def submit_crva(
    crva_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> dict:
    """Report the CRVA to GCoM: only a `generated` CRVA becomes `submitted`."""
    await simulate_latency(sc)
    crva = get_owned_crva(crva_id, city)
    if crva["status"] != "generated":
        raise HTTPException(
            status_code=409,
            detail=f"Only a generated CRVA can be submitted (status is {crva['status']!r})",
        )
    crva["status"] = "submitted"
    return crva
