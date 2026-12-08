"""Reference routes: the pick lists and the field keys every step uses."""

from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.contract.reference import Taxonomy
from app.contract.steps import Step, StepField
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


@router.get("/crva/fields", response_model=list[StepField])
async def get_fields(
    step: Annotated[Step | None, Query()] = None, sc: Scenario = Depends(scenario)
) -> list[dict]:
    """The answer and level keys of each step, so no client keys a field by its label."""
    await simulate_latency(sc)
    return [f for f in load_fixture("fields") if step is None or f["step"] == step]
