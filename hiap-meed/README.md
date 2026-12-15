# HIAP-MEED

`hiap-meed` is a synchronous FastAPI service that ranks city climate actions (MEED prioritization) and generates output-plan reports. The CityCatalyst backend ([`MeedApiService.ts`](../app/src/backend/MeedApiService.ts)) calls it through `HIAP_MEED_API_URL` (see `app/env.example`). It reads city, action, policy, feasibility and finance data from the Global API, and the legal classification CSV from S3.

- [`docs/pipeline-description.md`](docs/pipeline-description.md): pipeline flow, scoring, fallbacks and the ranking response.
- [`docs/prioritization-accuracy-initial-benchmark.md`](docs/prioritization-accuracy-initial-benchmark.md): planned validation of ranking quality.
- [`../docs/MeedEndpoints.md`](../docs/MeedEndpoints.md): the CityCatalyst integration boundary.
- Repository-wide agent rules and convention checks: the root [`AGENTS.md`](../AGENTS.md).

## Getting started

### 1. Configure the environment

From `hiap-meed/`:

```bash
cp .env.example .env
```

Every setting is described in `.env.example`, and LLM model settings in `llm_config.yaml`. A first local run needs:

- `OPENAI_API_KEY` for reports, explanations and translations.
- AWS credentials that boto3 can find (access keys or the default provider chain) while `HIAP_MEED_LEGAL_DATA_SOURCE=s3`. Without them every ranking and report request fails with HTTP `503`. Set `HIAP_MEED_LEGAL_DATA_SOURCE=mock` to run without S3.
- `MLFLOW_TRACKING_USERNAME` and `MLFLOW_TRACKING_PASSWORD` for the hosted MLflow, or `MLFLOW_ENABLED=false`.
- Leave `OPENROUTER_API_KEY` empty. Only the release-time sidecar scripts below use it.

### 2. Install dependencies

Requires Python 3.12+ and `uv`. From `hiap-meed/`:

```bash
uv sync
```

### 3. Run the API

```bash
uv run python -m app.main
```

Check `http://localhost:8000/health` and the OpenAPI docs at `http://localhost:8000/docs`.

To run in Docker instead, `bash docker_startup.sh` builds the image and runs it with `logs/` mounted at `/app/logs`. From a container, a host-side `kubectl port-forward` of MLflow needs a host address the container can reach, for example `MLFLOW_TRACKING_URI=http://host.docker.internal:5000` on Docker Desktop; `localhost` inside the container is the container itself.

To run MLflow locally too, set `MLFLOW_TRACKING_URI=http://mlflow:5000` in `.env` and run `docker compose up --build` (hiap-meed on port 8000, MLflow UI on port 5000). The compose MLflow container allows any host, so use it only locally.

`compose.yaml` and `docker_startup.sh` mount `./logs` at `/app/logs`, which matches `LOG_DIR=logs`. If you change `LOG_DIR`, change the mount too, or logs stay inside the container.

## Testing

From `hiap-meed/` (this is what CI runs):

```bash
uv run pytest -c pytest.ini -m "not external"
```

Tests marked `external` call live services and need credentials:

```bash
uv run pytest -c pytest.ini -m external
```

To inspect the output-plan context without LLM calls, post `data/mock/output_plan_request_mock.json` to `POST /v1/reports/output-plan` with `debugContextOnly` set to `true`. This mode still refetches context through the configured data clients, so for a deterministic result set all six `HIAP_MEED_*_DATA_SOURCE` switches (city, action pathways, legal, policy scores, mitigation feasibility, financial feasibility) to `mock`. `data/mock/output_plan_grouped_city_fit_request_mock.json` selects `icare_0121` and reproduces the grouping of a repeated city indicator (poverty rate) into one City Fit row.

## Output-plan reports

- Callers render only `chapters[].title`, `chapters[].markdown` and `chapters[].limitations`. Chapter `source_refs`, response metadata, `source_context`, the `chapter_inputs.json` and `report_context.json` artifacts, and MLflow artifacts are diagnostics.
- Legal references appear as plain source names. The legal CSV has `legal_reference_1` to `legal_reference_6` labels and no URL columns. Links need an upstream legal-data schema change, not inferred or hard-coded URLs.
- Report chapter and translation calls use `chat.completions.create` with a strict JSON Schema plus Pydantic validation, not `.parse`, so MLflow OpenAI autologging can serialize traces without `message.parsed` warnings. Do not switch them to `.parse`.

### Legal authority-scope sidecar (release-time)

`authority_scope` in output-plan reports comes only from a reviewed, versioned sidecar in S3 beside the legal CSV (default prefix `<CSV parent>/authority-scope/`), never from phrase matching or a per-report model call.

- The legal/SSG data release owner produces it at release time with `uv run python -m app.scripts.generate_authority_scope_sidecar`. The script's docstring describes generation, `--apply-review` and `--publish`.
- Generation and `uv run python -m app.scripts.evaluate_authority_scope_corpus --live` call a paid model (Jev via OpenRouter, `OPENROUTER_API_KEY`). Report-serving pods only read the sidecar and must never get that key.
- A sidecar matches only the legal CSV ETag it was generated from. Whenever the legal CSV is re-uploaded, regenerate, review and publish a new sidecar in the same release, or all reports silently fall back to conservative wording.
- Missing, stale, low-confidence, pending or rejected classifications fall back to conservative `qualified`/`unspecified` wording.

## Operational notes

- The action catalogue request sends no `limit`, so it relies on the Global API default of 500 rows (maximum 2000). A larger catalogue is silently truncated.
- MLflow logging fails open, but run open/close and artifact uploads are synchronous, so a slow or unreachable tracking server adds request latency, bounded by the `MLFLOW_HTTP_REQUEST_*` timeout and retry settings.
- Routes are synchronous `def` handlers that FastAPI runs in its threadpool, which matches the synchronous data clients. If the data clients become async, convert the orchestrator, the report path and the routes to `async def` end to end.
- Exception: the output-plan admission slot (`get_output_plan_generation_slot`) is an async dependency, so requests waiting for a per-pod slot do not occupy threadpool workers. Keep it async.
