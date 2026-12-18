"""Term routes: map the sources' terms to IPCC terms and save the result."""

from fastapi import APIRouter, Depends

from app.contract.steps import TermMapping, TermsMapRequest, TermsSave
from app.deps import city_id, require_bearer
from app.mock.fixtures.loader import load_fixture
from app.mock.scenarios import Scenario, scenario, simulate_latency
from app.mock.store import store
from app.routes.assessment import get_owned_crva

router = APIRouter(
    tags=["terms"], dependencies=[Depends(require_bearer), Depends(city_id)]
)


@router.post("/terms/map", response_model=list[TermMapping])
async def map_terms(
    body: TermsMapRequest,
    city: str = Depends(city_id),
    sc: Scenario = Depends(scenario),
) -> list[dict]:
    await simulate_latency(sc)
    get_owned_crva(body.crva_id, city)
    document_ids = {
        d["file"]: d["document_id"]
        for d in store.documents.values()
        if d["crva_id"] == body.crva_id
    }
    return [
        {
            "term": row["term"],
            "where": {
                "document_id": document_ids.get(row["where"]["file"]),
                "page": row["where"]["page"],
            },
            "ipcc_term": row["ipccTerm"],
            "kind": row["kind"],
            "status": row["status"],
            "choices": row.get("choices"),
        }
        for row in load_fixture("terms")
    ]


@router.get("/crva/{crva_id}/terms", response_model=TermsSave)
async def get_terms(
    crva_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> TermsSave:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    return store.terms.get(crva_id, TermsSave(mappings=[], confirmed=False))


@router.put("/crva/{crva_id}/terms", response_model=TermsSave)
async def save_terms(
    crva_id: str,
    body: TermsSave,
    city: str = Depends(city_id),
    sc: Scenario = Depends(scenario),
) -> TermsSave:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    store.terms[crva_id] = body
    return body
