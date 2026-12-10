---
inclusion: fileMatch
fileMatchPattern: '{global-api/**/*.py,climate-advisor/**/*.py,hiap/**/*.py,hiap-meed/**/*.py}'
---

<!-- Mirrors .cursor/rules/python-fastapi.mdc — keep both in sync. Description: Python FastAPI patterns for global-api, climate-advisor, hiap, hiap-meed services -->
# Python FastAPI Services

## Services Overview

| Service | Path | DB | Key Libs |
|---------|------|------|----------|
| global-api | `global-api/` | PostgreSQL (SQLAlchemy + Alembic) | GeoPandas, OSMnx, xarray |
| climate-advisor | `climate-advisor/service/` | PostgreSQL + pgvector | OpenAI Agents SDK, OpenAI, SQLAlchemy |
| hiap | `hiap/` | — | LangChain, ChromaDB, XGBoost, scikit-learn |
| hiap-meed | `hiap-meed/` | — | FastAPI, pandas, NumPy, OpenAI, MLflow |

## global-api Conventions

- **ORM**: SQLAlchemy with Alembic migrations (`global-api/migrations/`)
- **Entry**: `global-api/main.py` with Uvicorn
- **Linting**: black, flake8, mypy
- **Tests**: pytest + pytest-cov
- **Deps**: `global-api/requirements.txt`

## climate-advisor Conventions

- **Architecture**: OpenAI Agents SDK agents with retrieval tools; LangChain text splitters are used for source processing
- **Vector store**: pgvector (PostgreSQL extension)
- **Auth**: Write requests validate the bearer identity through CityCatalyst Core and bind it to the claimed user ID (`climate-advisor/service/app/utils/citycatalyst_auth.py`). Outbound Core calls use service credentials via `X-Service-Name`/`X-Service-Key` and scoped bearer tokens where required.
- **Streaming**: SSE (Server-Sent Events)
- **Deps**: `climate-advisor/pyproject.toml` + `climate-advisor/uv.lock` (`uv`)

## hiap / hiap-meed Conventions

- **Package manager**: `uv` with `pyproject.toml` + `uv.lock`
- **Tests**: pytest
- **Deployment**: Kubernetes (`k8s/` subdirectory)

## Common Patterns

```python
from fastapi import FastAPI, HTTPException, Depends
from pydantic import BaseModel

app = FastAPI()

class MyRequest(BaseModel):
    name: str
    value: float

@app.post("/v1/endpoint")
async def my_endpoint(request: MyRequest):
    try:
        result = process(request)
        return {"data": result}
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
```

## Running Locally

```bash
# global-api
cd global-api && pip install -r requirements.txt && python main.py

# hiap
cd hiap && uv sync && uv run uvicorn app.main:app --reload

# hiap-meed
cd hiap-meed && uv sync && uv run uvicorn app.main:app --reload
```
