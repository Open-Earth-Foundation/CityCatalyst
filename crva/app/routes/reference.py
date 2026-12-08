"""Reference routes: the pick lists every step uses."""

from fastapi import APIRouter, Depends

from app.contract.reference import Taxonomy
from app.deps import city_id, require_bearer
from app.mock.fixtures.loader import load_fixture
from app.mock.scenarios import Scenario, scenario, simulate_latency

router = APIRouter(
    tags=["reference"], dependencies=[Depends(require_bearer), Depends(city_id)]
)


@router.get("/crva/taxonomy", response_model=Taxonomy)
async def get_taxonomy(sc: Scenario = Depends(scenario)) -> dict:
    await simulate_latency(sc)
    return load_fixture("taxonomy")
