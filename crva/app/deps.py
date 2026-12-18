from fastapi import Header, HTTPException


def require_bearer(authorization: str | None = Header(None)) -> None:
    """Accept any bearer token; reject requests without one."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token")


def city_id(x_city_id: str = Header(...)) -> str:
    """Return the city the request is scoped to (422 when the header is missing)."""
    return x_city_id
