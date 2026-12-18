"""Assessment routes: create, list, read, update and delete a city's CRVAs."""

from copy import deepcopy
from datetime import UTC, datetime
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException, Response

from app.contract.assessment import Crva, CrvaCreate, CrvaPatch
from app.contract.steps import TermsSave
from app.contract.versions import CrvaVersion, CrvaVersionBundle, ReadyToReport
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
    """Delete a CRVA. Only a `draft` can be deleted; any other status is `409`."""
    await simulate_latency(sc)
    crva = get_owned_crva(crva_id, city)
    if crva["status"] != "draft":
        raise HTTPException(
            status_code=409,
            detail=f"Only a draft CRVA can be deleted (status is {crva['status']!r})",
        )
    store.delete_crva(crva_id)
    return Response(status_code=204)


def frozen_inputs(crva_id: str, crva: dict) -> dict:
    """A deep copy of everything the city saved, as a version bundle holds it."""
    risks = store.risks.get(crva_id, {})
    priority = risks.get("priority")
    return deepcopy(
        {
            "crva": crva,
            "answers": store.answers.get(crva_id, {}),
            "levels": store.levels.get(crva_id, {}),
            "key_risks": risks.get("key", []),
            "priority_risk_ids": list(priority.ids) if priority else [],
            "adaptive_factors": risks.get("factors", []),
            "terms": store.terms.get(crva_id, TermsSave(mappings=[], confirmed=False)),
        }
    )


def summary(version: dict) -> dict:
    return {k: v for k, v in version.items() if k in CrvaVersion.model_fields}


@router.post("/crva/{crva_id}/generate", response_model=CrvaVersion)
async def generate_crva(
    crva_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> dict:
    """Freeze the CRVA as a new version; `draft` or `generated` becomes `generated`.

    Synchronous. Allowed with missing or unconfirmed answers: the version lists
    the unconfirmed keys, so Review can show them. `409` once Ready to Report.
    """
    await simulate_latency(sc)
    crva = get_owned_crva(crva_id, city)
    if crva["status"] == "ready_to_report":
        raise HTTPException(status_code=409, detail="CRVA is already ready to report")
    crva["status"] = "generated"
    versions = store.versions.setdefault(crva_id, [])
    inputs = frozen_inputs(crva_id, crva)
    version = {
        "version": len(versions) + 1,
        "created_at": datetime.now(UTC),
        "unconfirmed": sorted(
            k for k, a in inputs["answers"].items() if not a.confirmed
        ),
        "ready_at": None,
        **inputs,
    }
    versions.append(version)
    return summary(version)


@router.get("/crva/{crva_id}/versions", response_model=list[CrvaVersion])
async def list_versions(
    crva_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> list[dict]:
    """The CRVA's generated versions, newest first; `[]` before the first Generate."""
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    return [summary(v) for v in reversed(store.versions.get(crva_id, []))]


@router.get("/crva/{crva_id}/versions/{version}", response_model=CrvaVersionBundle)
async def get_version(
    crva_id: str,
    version: int,
    city: str = Depends(city_id),
    sc: Scenario = Depends(scenario),
) -> dict:
    """One version with its frozen inputs. Unknown version is `404`."""
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    versions = store.versions.get(crva_id, [])
    if not 1 <= version <= len(versions):
        raise HTTPException(status_code=404, detail="Version not found")
    return versions[version - 1]


@router.post("/crva/{crva_id}/ready-to-report", response_model=ReadyToReport)
async def mark_ready_to_report(
    crva_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> dict:
    """Mark the latest version Ready to Report: only a `generated` CRVA moves on.

    The CRVA ends here; the Report module submits to GCoM. The real service also
    refuses with 409 while the CRVA is incomplete (a Core answer missing or not
    confirmed, or fewer than 4 enabling or 4 inhibiting factors). The mock does
    not check completeness.
    """
    await simulate_latency(sc)
    crva = get_owned_crva(crva_id, city)
    if crva["status"] != "generated":
        raise HTTPException(
            status_code=409,
            detail=(
                "Only a generated CRVA can be marked ready to report "
                f"(status is {crva['status']!r})"
            ),
        )
    crva["status"] = "ready_to_report"
    latest = store.versions[crva_id][-1]
    latest["ready_at"] = datetime.now(UTC)
    return {"version": latest["version"], "ready_at": latest["ready_at"]}
