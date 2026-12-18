"""Operational routes, hidden from the contract schema."""

import os

from fastapi import APIRouter, HTTPException, Response

from app.mock.store import reset_store

router = APIRouter()


@router.post("/mock/reset", status_code=204, include_in_schema=False)
def reset() -> Response:
    """Clear the in-memory store. Off unless CRVA_MOCK_ALLOW_RESET=1 (local use only).

    The dev deploy leaves it off, so nothing in the cluster can wipe every city's
    data; `kubectl rollout restart deployment crva-mock-dev` resets dev instead.
    """
    if os.getenv("CRVA_MOCK_ALLOW_RESET") != "1":
        raise HTTPException(status_code=404)
    reset_store()
    return Response(status_code=204)
