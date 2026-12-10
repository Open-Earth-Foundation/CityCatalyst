# Plan Creator

This is the current action implementation plan module, mounted by `hiap/app/main.py` under `/plan-creator`. It runs a LangGraph agent sequence using city inputs, action data from the Global API, and national-strategy context when available. The separate `plan_creator_legacy` module serves `/plan-creator-legacy`.

## Setup and run

Run these commands from `hiap/` (the service root):

```bash
cp .env.example .env
uv sync --dev
cd app
uv run python -m main
```

Configure `.env` before starting. This module requires `OPENAI_API_KEY`, `OPENAI_MODEL_NAME_PLAN_CREATOR`, `OPENAI_MODEL_NAME_PLAN_TRANSLATION`, and `LANGCHAIN_PROJECT_NAME_PLAN_TRANSLATION`; several are checked at import time. The shared HIAP application imports other modules with additional configuration requirements: see `hiap/.env.example` and `hiap/README.md`. `CCGLOBAL_API_BASE_URL` selects the upstream API for actions, city context, and CCRA data.

For Docker, run from `hiap/`:

```bash
docker build -t hiap .
docker run --rm --env-file .env -p 8000:8000 hiap
```

The image starts the whole HIAP API, including both plan creators. Its startup script downloads vector stores from S3 unless `HIAP_SKIP_S3_DOWNLOADS=true` (or `1`). Downloads require `S3_BUCKET_NAME` and AWS credentials. Direct local startup above does not run that download step.

## API workflow

Use `http://localhost:8000/docs` for the request schemas defined in `hiap/app/plan_creator_bundle/plan_creator/models.py`.

1. `POST /plan-creator/v1/start_plan_creation` accepts `cityData` (nested `cityContextData` and `cityEmissionsData`), `actionId`, and optional `countryCode` (default `BR`) and `language` (default `en`). Locodes use the form `BR RIO`. It returns HTTP 202 with `taskId` and `status`.
2. Poll `GET /plan-creator/v1/check_progress/{task_uuid}` using that task ID. Statuses are `pending`, `running`, `completed`, or `failed`.
3. Retrieve `GET /plan-creator/v1/get_plan/{task_uuid}` after completion. The response has `metadata` and `content`; an unfinished task returns 409 and a failed task returns 500.
4. `POST /plan-creator/v1/translate_plan` accepts `inputPlan`, `inputLanguage`, and `outputLanguage` and returns another task ID. Use the same progress and retrieval endpoints.

Tasks run in daemon threads and results live in a process-local dictionary (`task_storage.py`). They are lost on restart and are not shared across worker processes. This module has no `local_call.py` CLI or `data/input/` examples.

The graph currently generates introduction, subactions, institutions, milestones, MER indicators, adaptation, mitigation, and SDGs, followed by translation. Timeline and cost-budget agents are disabled in `graph_definition.py`; their response models remain placeholders.

## Vector-store context

The shared loader (`hiap/app/utils/get_vectorstore_local.py`) reads Chroma stores from `hiap/app/runtime_data/vector_stores/<collection_name>/`. National-strategy retrieval selects `<country_code_lowercase>_national_strategy_<action_type>`, for example `br_national_strategy_mitigation`, using `text-embedding-3-large` embeddings. It does not use a module-local `all_docs_db_small_chunks` store.

From `hiap/app/`, download stores explicitly with:

```bash
uv run python -m scripts.download_vectorstore_from_s3_bulk
```

The downloader reads `data/vector_stores/` in the configured S3 bucket and skips local collections containing `chroma.sqlite3`. Missing local stores cause the national-strategy helper to return empty context; plan generation still requires its upstream data and LLM calls. For store creation and document ingestion, inspect the shared scripts under `hiap/app/scripts/` rather than the old module-local population instructions.

## Tests

From `hiap/`, run the API regression tests (with upstream and generation work mocked):

```bash
uv run pytest tests/integration/test_plan_creator_api.py
```
