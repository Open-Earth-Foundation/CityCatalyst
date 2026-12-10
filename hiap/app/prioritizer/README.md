# Prioritizer

This package contains the API, models, background tasks and ranking utilities for prioritizing climate actions. `api.py` defines routes mounted under `/prioritizer` by `hiap/app/main.py`; `tasks.py` executes jobs and `task_storage.py` holds their in-memory state.

## Directories

- `data/`: Ranking data and trained model artifacts.
- `schema/`: JSON schemas for data files; API validation uses `models.py`.
- `scripts/`: Maintenance utilities for schema/city-data validation, adaptation effectiveness updates and action translation.
- `utils/`: Ranking, comparison, filtering and explanation helpers.
- `ml_pipeline/`: Training notebooks and comparison datasets.

## Usage

See [the HIAP README](../../README.md) for installation, local/Docker startup and tests. This package has no `local_call.py` or `scripts/run_pipeline` entry point. The separate [cap-off workflow](../cap_off_app/README.md) contains scripts for legacy frontend artifacts.

Start a job with `POST /prioritizer/v1/start_prioritization` (or `start_prioritization_bulk` for multiple cities). The API returns HTTP 202 with `taskId` and status. Poll `GET /prioritizer/v1/check_prioritization_progress/{task_uuid}` and retrieve results with `GET /prioritizer/v1/get_prioritization/{task_uuid}` (or `get_prioritization_bulk`). If upstream actions cannot be loaded, the start endpoint still returns 202 with a failed task status.

### Data import

Global API URLs use `CCGLOBAL_API_BASE_URL`, defaulting to `https://ccglobal.openearth.dev`:

1. Actions: `{CCGLOBAL_API_BASE_URL}/api/v0/climate_actions?language=en`, fetched once per incoming prioritization request and reused within that request.
2. City context: `{CCGLOBAL_API_BASE_URL}/api/v0/city_context/city/{locode}`, fetched for mitigation or combined prioritization.
3. City CCRA: `{CCGLOBAL_API_BASE_URL}/api/v0/ccra/risk_assessment/city/{locode}/current`, fetched for adaptation or combined prioritization.
4. City population and GHGI sector totals arrive under `cityData.cityContextData` and `cityData.cityEmissionsData`; bulk requests use `cityDataList`. See `models.py` for fields and validation.

### Explanations and LangSmith

`EXPLANATIONS_ENABLED` defaults to `true`; setting it to `false` disables explanation generation during ranking. Separate `create_explanations` and `translate_explanations` jobs are available under `/prioritizer/v1/`.

For LangSmith tracing, set `LANGCHAIN_TRACING_V2=true`, `LANGCHAIN_API_KEY` and `LANGCHAIN_PROJECT_NAME_PRIORITIZER` (and `LANGCHAIN_ENDPOINT` if needed). The explanation helper uses function-level `@traceable` instrumentation. Its import-time checks require `LANGCHAIN_PROJECT_NAME_PRIORITIZER`, `OPENAI_API_KEY` and `OPENAI_MODEL_NAME_EXPLANATIONS` even when ranking explanations or tracing are disabled. See `hiap/.env.example` and the HIAP README for the full service configuration.
