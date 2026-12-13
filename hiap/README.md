## High Impact Actions Prioritizer (HIAP)

HIAP is the **backend API** inside the [`CityCatalyst`](../README.md) mono-repo that:

- **Prioritizes** climate actions for a city (`/prioritizer/*`)
- **Generates** action implementation plans (`/plan-creator/*`)
- Still mounts a **legacy plan creator** API (`/plan-creator-legacy/*`; see [Operational notes](#operational-notes))

### Repository layout (this folder)

```
hiap/
├── app/                   # FastAPI application code (run from inside this folder)
│   ├── main.py            # FastAPI entry point (defines `app`)
│   ├── run.sh             # Docker entrypoint (downloads vector stores from S3, then runs uvicorn)
│   ├── prioritizer/       # Prioritizer API, models and pipeline logic
│   ├── plan_creator_bundle/
│   │   ├── plan_creator/          # Current plan-creator endpoints
│   │   └── plan_creator_legacy/   # Legacy plan-creator endpoints
│   ├── services/          # HTTP clients to upstream CityCatalyst “global” APIs
│   ├── scripts/           # Maintenance utilities (S3 downloads, uploads, translations, etc.)
│   └── cap_off_app/       # Optional: data refresh for a legacy “cap off” prototype
├── tests/                 # Unit and integration tests
├── k8s/                   # Kubernetes manifests
├── Dockerfile             # Container image definition (uses `uv` + `uv.lock`)
├── pyproject.toml         # Python dependencies (source of truth)
├── uv.lock                # Locked dependency set used by Docker
└── .env.example           # Example environment variables (DO NOT commit real secrets)
```

## Architecture (high level)

```mermaid
flowchart LR
  FE["Client application"] -->|HTTP| API["FastAPI app (app/main.py)"]
  API --> Routes["API routes: prioritizer, plan-creator, plan-creator-legacy"]
  Routes --> Tasks["Async execution and in-memory task storage"]
  Routes --> CC["CityCatalyst Global API (CCGLOBAL_API_BASE_URL)"]
  Routes --> LLM["OpenAI provider (optional by endpoint)"]
  RunSh["Docker startup: app/run.sh"] -->|starts| API
  RunSh -. downloads artefacts .-> S3["AWS S3 bucket (vector stores and JSON artefacts)"]
```

The CityCatalyst web app calls HIAP through `HIAP_API_URL`.

## Getting started (local dev)

### Prerequisites

- **Python 3.12+**
- Internet access to the configured Global API host (defaults to `ccglobal.openearth.dev`)

### 1) Create `.env`

Copy `.env.example` to `.env` and configure it before starting the server.

- Router imports require a nonempty `OPENAI_API_KEY`, the explanation, explanation-translation, current/legacy plan-creator, plan-translation and web-search model variables listed below, plus `LANGCHAIN_PROJECT_NAME_PRIORITIZER` and `LANGCHAIN_PROJECT_NAME_PLAN_TRANSLATION`, even just to browse `/docs`. Disabling explanations does not bypass these import-time checks.
- Set `API_HOST=0.0.0.0` and `API_PORT=8000`, or remove those entries to use defaults. The copied example leaves them blank; blank values do not select defaults (and an empty `API_PORT` prevents `python main.py` from starting).
- `CCGLOBAL_API_BASE_URL` must be unset (the example keeps it commented out) or set to a real URL. An empty value does not fall back to the default and breaks every Global API call.
- Actual LLM requests need a valid OpenAI key. Docker startup additionally needs S3 access unless downloads are skipped.
- Never commit `.env` (it can contain secrets). Use `.env.example` to document required variables.

Windows (cmd.exe):

```bat
copy .env.example .env
```

macOS / Linux:

```bash
cp .env.example .env
```

### Environment variables (what they do)

The service loads `.env` at startup (see `app/main.py`). The variables below come from `hiap/.env.example`.

- **OpenAI / LLM**
  - **`OPENAI_API_KEY`**: API key used by endpoints that call the LLM (plan creation, explanations, translations).
  - **`OPENAI_MODEL_NAME_EXPLANATIONS`**: Model for generating prioritization explanations.
  - **`OPENAI_MODEL_NAME_EXPLANATIONS_TRANSLATION`**: Model for translating explanations.
  - **`OPENAI_MODEL_NAME_PLAN_CREATOR`**: Model for the current plan creator.
  - **`OPENAI_MODEL_NAME_PLAN_CREATOR_LEGACY`**: Model for the legacy plan creator.
    - Both Terra-backed plan creators set `reasoning_effort="none"` because their
      Chat Completions agents use function tools.
  - **`OPENAI_MODEL_NAME_PLAN_TRANSLATION`**: Model for translating plans.
  - **`OPENAI_MODEL_NAME_ACTION_TRANSLATION`**: Model used by the climate-action translation maintenance script.
  - **`OPENAI_MODEL_NAME_WEB_SEARCH`**: Search model used by the plan creator's web-search tool.
  - GPT-5.6 requests omit `temperature` so the API uses the model-supported default.
    Explanation and translation requests also use `reasoning_effort="none"`.
  - **`OPENAI_TIMEOUT_SECONDS`**: Timeout (seconds) for explanation generation and explanation translation calls (default: 60).
  - **`OPENAI_MAX_RETRIES`**: Retry count for those explanation calls (default: 3).

- **LangSmith / LangChain tracing**
  - **`LANGCHAIN_TRACING_V2`**: Set to `true` to enable tracing; `false` (or empty) to disable.
  - **`LANGCHAIN_ENDPOINT`**: LangSmith endpoint.
  - **`LANGCHAIN_API_KEY`**: LangSmith API key.
  - **`LANGCHAIN_PROJECT`**: Base LangSmith project name.
  - **`LANGCHAIN_PROJECT_NAME_PRIORITIZER`**: Required nonempty project name for prioritizer traces, even with tracing disabled.
  - **`LANGCHAIN_PROJECT_NAME_PLAN_TRANSLATION`**: Required nonempty project name for plan translation traces, even with tracing disabled.
  - Structured-output helpers (`chat.completions.parse` for explanations / translations) use a plain OpenAI client plus function-level `@traceable`. They do **not** use `wrap_openai`, which would serialize the SDK `parsed` field and emit noisy Pydantic warnings.

- **AWS / S3 (used by Docker startup + some scripts)**
  - **`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`**: Explicit credentials for reading vector stores from S3; boto3 can also use its standard credential chain (for example an IAM role).
  - **`S3_BUCKET_NAME`**: Bucket containing vector stores / artefacts.

- **FastAPI runtime**
  - **`API_HOST`**: Host for `python main.py` (default when unset: `0.0.0.0`). Docker startup binds `0.0.0.0` directly.
  - **`API_PORT`**: Port for `python main.py` (default when unset: `8000`). Docker startup uses port `8000` directly.

- **Upstream Global API**
  - **`CCGLOBAL_API_BASE_URL`**: Base URL for actions, city context, and CCRA data. Defaults to `https://ccglobal.openearth.dev` when unset; an empty value breaks the calls. The production deployment step in `../.github/workflows/hiap-tag.yml` configures `https://api.citycatalyst.io`; verify the deployed value when operating an environment.

- **Docker startup behavior**
  - **`HIAP_SKIP_S3_DOWNLOADS`**: Set to `true` (or `1`) to skip S3 downloads in `app/run.sh` and start the API immediately.
    - Useful when S3 access is not available.
    - See the Docker section below for endpoint-level impact.

- **Prioritizer performance / behavior**
  - **`BULK_CONCURRENCY`**: Max worker processes for bulk prioritization (default: CPU count).
  - **`SUBTASK_TIMEOUT_SECONDS`**: Timeout (seconds) per bulk city subtask (default: 300).
  - **`XGBOOST_NUM_THREADS`**: Threads used per XGBoost prediction.
  - **`EXPLANATIONS_ENABLED`**: Set to `false` to disable explanation generation (useful for debugging). The code default is `true`, but the example sets `false`, so a copied `.env` ranks actions without explanations.
  - **`LOG_PARALLELISM`**: Enables extra logging around parallel execution (value `1` = on).

- **Logging**
  - **`LOG_LEVEL`**: Logging level (e.g. `INFO`, `DEBUG`).

### 2) Install dependencies

HIAP uses `uv` with `pyproject.toml` (and `uv.lock`) as the single source of truth.

`uv` is typically installed **once** (globally) and then used per-project.

- Install `uv` by following the official instructions: [uv documentation](https://docs.astral.sh/uv/)
- (Optional) Verify your install: `uv --version`

Then, from `hiap/`, run `uv sync`. It will create and manage a local virtual environment (usually `.venv`) automatically.

Windows (cmd.exe):

```bat
uv sync --dev
```

macOS / Linux:

```bash
uv sync --dev
```

### 3) Run the API

Important: `app/` is not a Python package (no `__init__.py`), so **run from inside `hiap/app`**.

Windows (cmd.exe):

```bat
cd app
uv run python main.py
```

macOS / Linux:

```bash
cd app
uv run python main.py
```

Once running:

- **Swagger UI**: `http://localhost:8000/docs`
- **Health**: `http://localhost:8000/`

A local run does not download vector stores; without them, explanations and plans get no national-strategy context. To fetch them into `app/runtime_data/vector_stores/` (needs the S3 settings above), run from `hiap/app`:

```bash
uv run python -m scripts.download_vectorstore_from_s3_bulk
```

## Run locally with Docker

The Docker image runs `app/run.sh`, which by default **lists and downloads vector stores from S3 on startup**, skipping valid local collections. It requires `S3_BUCKET_NAME` and AWS access through boto3’s credential chain; download errors stop startup.

If you just want to start the API without S3 access, set `HIAP_SKIP_S3_DOWNLOADS=true`. With the import-time environment settings above configured, the API can start, but **some features may degrade or fail** if they require those artefacts.

From the repository's `hiap/` directory, build the image.

Windows (`cmd.exe`):

```bat
docker build -t hiap-app .
```

macOS / Linux:

```bash
docker build -t hiap-app .
```

The container also requires the OpenAI/model and project-name settings listed above, even when S3 downloads are skipped. For local startup without S3 access, run:

```bash
docker run -it --rm --name hiap-local -p 8000:8000 --env-file .env --env HIAP_SKIP_S3_DOWNLOADS=true hiap-app
```

The image name (`hiap-app`) must be the final argument. Do not add a standalone `-e`: both `-e` and `--env` require a following `NAME=value` or variable name. A trailing `-e` produces `flag needs an argument: 'e' in -e`.

If `.env` contains valid `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, and `S3_BUCKET_NAME` values and you want the startup script to download the artefacts, run without the override:

```bash
docker run -it --rm --name hiap-local -p 8000:8000 --env-file .env hiap-app
```

Once the container reports that the server has started, open:

- Swagger UI: `http://localhost:8000/docs`
- Health endpoint: `http://localhost:8000/`

Stop the foreground container with `Ctrl+C`. Because `--rm` is set, Docker removes the stopped container automatically.

### Feature impact when S3 downloads are skipped

If `HIAP_SKIP_S3_DOWNLOADS=true` and no local vector stores are present under `app/runtime_data/vector_stores/`:

- **No vector store dependency** (still requires valid request data, upstream access where used, and OpenAI access for translations)
  - Prioritization ranking (`/prioritizer/v1/start_prioritization`, `/prioritizer/v1/start_prioritization_bulk`); when `EXPLANATIONS_ENABLED=true`, the explanation step also attempts vector-store retrieval and falls back to empty context for missing stores.
  - Progress/result polling endpoints
  - Explanation translation endpoint (`/prioritizer/v1/translate_explanations`)

- **Works, but with reduced context quality**
  - Explanation creation endpoint (`/prioritizer/v1/create_explanations`)
  - It attempts to retrieve national strategy context from vector stores; when unavailable, it falls back to empty context and still generates explanations.

- **Most likely degraded and may fail depending on request/model behavior**
  - Plan creator endpoints (`/plan-creator/v1/start_plan_creation`, `/plan-creator-legacy/start_plan_creation`)
  - These flows rely on retriever tools backed by vector stores for sub-actions, strategy context, and indicators.
  - Without those stores, output quality can drop significantly and some runs may fail.

## What upstream data HIAP uses

The actions, city-context and CCRA clients build URLs from `CCGLOBAL_API_BASE_URL` (default when unset: `https://ccglobal.openearth.dev`).

- **Actions**: `{CCGLOBAL_API_BASE_URL}/api/v0/climate_actions`
- **City context** (used for mitigation): `{CCGLOBAL_API_BASE_URL}/api/v0/city_context/city/{locode}`
- **CCRA** (used for adaptation; the prioritizer requests scenario `current`): `{CCGLOBAL_API_BASE_URL}/api/v0/ccra/risk_assessment/city/{locode}/{scenario}`
- **LLM (optional per endpoint)**: OpenAI via env vars in `.env`
- **S3 artefacts (Docker startup + some scripts)**: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `S3_BUCKET_NAME`

## Testing

From `hiap/`:

```bash
uv run pytest -c pytest.ini
```

To exclude tests marked `external` (live upstream contract checks), as CI does:

```bash
uv run pytest -c pytest.ini -m "not external"
```

For an optional coverage report (`pytest-cov` is not a declared dependency):

```bash
uv run --with pytest-cov pytest -c pytest.ini -m "not external" --cov=app --cov-report=html
```

Lint ratchet, from the repository root:

```bash
python tools/ruff_ratchet.py hiap
```

Agents also run `uv run pytest tests/unit/agent_conventions.py` from `hiap/`, and the base-comparison checks in the root [`AGENTS.md`](../AGENTS.md). The `agent_conventions.py` suites are opt-in and are excluded from ordinary pytest discovery.

## Deployment

- `.github/workflows/hiap-develop.yml` deploys to dev on a push to `develop` that touches `hiap/`.
- `hiap-test.yml` deploys to test on a push to `main` that touches `hiap/`.
- `hiap-tag.yml` deploys to prod on a `vX.Y.Z` tag.

## Operational notes

- Task state lives in separate in-memory dicts per feature (prioritizer, plan creator, legacy plan creator). A restart loses running and finished tasks, and another worker or replica cannot poll them. This works because every deployment runs `replicas: 1` (`k8s/deployment-*.yml`) and `app/run.sh` starts a single uvicorn worker; keep it that way unless task state moves to shared storage.
- `/plan-creator-legacy` is still mounted in `app/main.py`, but nothing else in this repository calls it; the web app uses `/plan-creator/v1`.
- The plan creators, explanations and translations make paid OpenAI calls.

## Optional: “cap off” artefacts

`app/cap_off_app/` exists to regenerate artefacts for a legacy proof-of-concept frontend.

If you need it, start at `app/cap_off_app/README.md`.
