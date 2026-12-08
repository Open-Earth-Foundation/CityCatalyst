"""Operational routes, hidden from the contract schema."""

from fastapi import APIRouter, Response

from app.mock.store import reset_store

router = APIRouter()


@router.post("/mock/reset", status_code=204, include_in_schema=False)
def reset() -> Response:
    reset_store()
    return Response(status_code=204)
