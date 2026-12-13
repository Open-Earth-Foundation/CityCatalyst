# HIAP-MEED

`hiap-meed` is a synchronous FastAPI service that implements the MEED prioritization pipeline. It sits between the CityCatalyst frontend and the upstream Global API, fetching city context and action data before running a configurable scoring pipeline. The CityCatalyst app calls it through `HIAP_MEED_API_URL` (see `app/env.example`).

See [`docs/pipeline-description.md`](docs/pipeline-description.md) for the top-level flow, the scoring weights and fallbacks, and the ranking response rules.
See [`docs/prioritization-accuracy-initial-benchmark.md`](docs/prioritization-accuracy-initial-benchmark.md) for the planned validation mechanism of ranking quality.
See [`../docs/MeedEndpoints.md`](../docs/MeedEndpoints.md) for the CityCatalyst integration boundary.
Repository-wide agent rules and convention checks are in the root [`AGENTS.md`](../AGENTS.md).

## Repository layout

```text
hiap-meed/
  app/                 # FastAPI application code
  tests/               # Unit and integration tests
  docs/                # Architecture and implementation docs
  Dockerfile           # Container image definition
  pyproject.toml       # Dependency source of truth (uv)
  uv.lock              # Locked dependencies (uv)
  .env.example         # Sample required environment variables
```

## Getting started

### 1. Configure the environment

Create `.env` from `.env.example` and set values:

```bash
cp .env.example .env
```

Recommended values for the standard hosted dev setup:

```env
API_HOST=0.0.0.0
API_PORT=8000
LOG_LEVEL=INFO
LOG_DIR=logs
LOCAL_ARTIFACTS_ENABLED=true
MLFLOW_ENABLED=true
MLFLOW_TRACKING_URI=https://mlflow-dev.openearth.dev
MLFLOW_TRACKING_USERNAME=<service-user>
MLFLOW_TRACKING_PASSWORD=<service-password>
MLFLOW_EXPERIMENT_NAME=hiap-meed
MLFLOW_ENVIRONMENT=dev
MLFLOW_HTTP_REQUEST_TIMEOUT=10
MLFLOW_HTTP_REQUEST_MAX_RETRIES=1
MLFLOW_HTTP_REQUEST_BACKOFF_FACTOR=1
MLFLOW_HTTP_REQUEST_BACKOFF_JITTER=0
GIT_PYTHON_REFRESH=quiet
MLFLOW_ASYNC_LOGGING_ENABLED=true
HIAP_MEED_CITY_DATA_SOURCE=api
CCGLOBAL_API_BASE_URL=https://ccglobal.openearth.dev
UPSTREAM_HTTP_TIMEOUT_SECONDS=30
UPSTREAM_HTTP_MAX_RETRIES=2
UPSTREAM_HTTP_RETRY_BACKOFF_SECONDS=0.5
OUTPUT_PLAN_MAX_CONCURRENT_REPORTS=3
OUTPUT_PLAN_QUEUE_TIMEOUT_SECONDS=120
HIAP_MEED_LEGAL_DATA_SOURCE=s3
HIAP_MEED_LEGAL_S3_BUCKET=test-global-api
HIAP_MEED_LEGAL_S3_KEY=raw_data/cl_ssg/cl_ssg_legal_signals/release/v2/legal-classification-v2.csv
HIAP_MEED_LEGAL_S3_REGION=
HIAP_MEED_ACTION_PATHWAYS_DATA_SOURCE=api
HIAP_MEED_ACTION_POLICY_SCORES_DATA_SOURCE=api
HIAP_MEED_ACTION_MITIGATION_FEASIBILITY_SCORES_DATA_SOURCE=api
HIAP_MEED_ACTION_FINANCIAL_FEASIBILITY_SCORES_DATA_SOURCE=api
HIAP_MEED_TOP_N=20
ACTIVITY_DATA_LEVEL_MAPPING=false
OPENAI_API_KEY=
# Release-job only. Do not inject into report-serving pods.
# OPENROUTER_API_KEY=
# Optional report-runtime sidecar overrides:
# HIAP_MEED_LEGAL_AUTHORITY_SCOPE_SIDECAR_PREFIX=
# HIAP_MEED_LEGAL_AUTHORITY_SCOPE_SIDECAR_KEY=
```

Variables:

- `API_HOST`: server bind host (default `0.0.0.0`)
- `API_PORT`: server bind port (default `8000`)
- `LOG_LEVEL`: Python logging level (for example `DEBUG`, `INFO`)
- `LOG_DIR`: output folder for `app.log` and optional local request artifacts
- `LOCAL_ARTIFACTS_ENABLED`: if `true`, writes per-request artifact files under `LOG_DIR/requests/...`; it affects only local files, not MLflow artifact uploads
- `MLFLOW_ENABLED`: if `true`, enables best-effort MLflow run, direct artifact, and OpenAI trace logging
- `MLFLOW_TRACKING_URI`: MLflow tracking server URL. The standard default is the hosted dev MLflow at `https://mlflow-dev.openearth.dev`. Override it to `http://mlflow:5000` only when running the fully local Docker Compose stack, or to `http://localhost:5000` when using `kubectl port-forward`.
- `MLFLOW_TRACKING_USERNAME`: non-admin service-account username used by MLflow clients
- `MLFLOW_TRACKING_PASSWORD`: service-account password; keep the real value only in local `.env` or GitHub Secrets
- `MLFLOW_EXPERIMENT_NAME`: MLflow experiment name used for all hiap-meed runs
- `MLFLOW_ENVIRONMENT`: environment tag attached to MLflow runs (use `dev`, `test`, or `prod`)
- `MLFLOW_HTTP_REQUEST_TIMEOUT`: MLflow client HTTP timeout in seconds. The default `10` accommodates short write bursts while keeping unavailable tracking calls bounded.
- `MLFLOW_HTTP_REQUEST_MAX_RETRIES`: number of extra MLflow HTTP retry attempts after the initial failure. Keep this low, for example `1`, so unreachable tracking URLs do not delay startup or requests for several minutes.
- `MLFLOW_HTTP_REQUEST_BACKOFF_FACTOR`: MLflow retry backoff multiplier. A value like `1` keeps the delay between retry attempts short and predictable.
- `MLFLOW_HTTP_REQUEST_BACKOFF_JITTER`: extra random delay added between MLflow retry attempts. Set this to `0` when you want deterministic fail-fast behavior during local testing.
- `GIT_PYTHON_REFRESH`: set to `quiet` to suppress mlflow related GitPython warnings when the `hiap-meed` process or `hiap-meed` container does not have a `git` executable; this only silences the warning and does not restore Git SHA capture
- `MLFLOW_ASYNC_LOGGING_ENABLED`: if `true`, MLflow tags, params, and metrics use async fluent logging; run open/close and artifact uploads remain synchronous
- `HIAP_MEED_CITY_DATA_SOURCE`: city input source (`api` or `mock`)
- `CCGLOBAL_API_BASE_URL`: shared Global API base host for upstream API-backed clients (default `https://ccglobal.openearth.dev` for local/dev)
- `UPSTREAM_HTTP_TIMEOUT_SECONDS`: shared timeout in seconds for upstream HTTP API calls (default `30`)
- `UPSTREAM_HTTP_MAX_RETRIES`: shared retry count for transient upstream HTTP failures (default `2`)
- `UPSTREAM_HTTP_RETRY_BACKOFF_SECONDS`: fixed sleep between upstream HTTP retry attempts (default `0.5`)
- `OUTPUT_PLAN_MAX_CONCURRENT_REPORTS`: maximum active output-plan requests per service process/pod (default `3`)
- `OUTPUT_PLAN_QUEUE_TIMEOUT_SECONDS`: maximum time an output-plan request waits for a per-pod generation slot before HTTP `429` (default `120`)
- `HIAP_MEED_LEGAL_DATA_SOURCE`: legal input source (`s3`, `mock`, or deprecated `api`; default `s3`)
- `HIAP_MEED_LEGAL_S3_BUCKET`: private S3 bucket for the legal classification CSV when `HIAP_MEED_LEGAL_DATA_SOURCE=s3`
- `HIAP_MEED_LEGAL_S3_KEY`: private S3 object key for the legal classification CSV when `HIAP_MEED_LEGAL_DATA_SOURCE=s3`
- `HIAP_MEED_LEGAL_S3_REGION`: optional explicit AWS region for the S3 client; leave blank to use the runtime AWS default region/provider chain
- `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`: credentials to read the legal CSV on a machine without IAM/workload identity; not needed when `HIAP_MEED_LEGAL_DATA_SOURCE=mock`
- `HIAP_MEED_LEGAL_AUTHORITY_SCOPE_SIDECAR_PREFIX`: optional override for the authority-scope sidecar prefix. Default is the legal CSV parent directory plus `authority-scope/` (for the current release: `raw_data/cl_ssg/cl_ssg_legal_signals/release/v2/authority-scope/`)
- `HIAP_MEED_LEGAL_AUTHORITY_SCOPE_SIDECAR_KEY`: optional exact sidecar object key; when unset, HIAP-MEED lists the prefix and uses the newest valid `authority-scope-v1-*.json` whose source ETag matches the CSV
- `OPENROUTER_API_KEY`: required only by the release-time Jev authority-scope scripts (`generate_authority_scope_sidecar`, `evaluate_authority_scope_corpus --live`). Report-serving pods use `OPENAI_API_KEY` and must not receive this secret
- `HIAP_MEED_ACTION_PATHWAYS_DATA_SOURCE`: action catalog source (`api` or `mock`)
- `HIAP_MEED_ACTION_POLICY_SCORES_DATA_SOURCE`: action policy scores input source (`api` or `mock`)
- `HIAP_MEED_ACTION_MITIGATION_FEASIBILITY_SCORES_DATA_SOURCE`: mitigation feasibility scores input source (`api` or `mock`)
- `HIAP_MEED_ACTION_FINANCIAL_FEASIBILITY_SCORES_DATA_SOURCE`: climate-finance feasibility scores input source (`api` or `mock`)
- `HIAP_MEED_TOP_N`: default number of ranked actions to return per city (default `20`)
- `ACTIVITY_DATA_LEVEL_MAPPING`: guarded future Impact mapping switch; `false` keeps true subsector-only matching, `true` calls the current stub and still returns subsector-only results
- `OPENAI_API_KEY`: API key used by OpenAI-backed features

LLM-specific non-secret settings now live in `llm_config.yaml`, including:

- `models.alignment_other_preference`
- `models.free_text_exclusions`
- `models.explanations`
- `models.explanation_translations`
- `models.output_plan`
- `features.free_text_exclusions_enabled`
- `features.explanations_enabled`
- `openai.timeout_seconds`
- `openai.max_retries`
- `jev.model_id` (pinned OpenRouter Decisions model, currently `typesafe/jev-1.13`)
- `jev.confidence_threshold`
- `jev.timeout_seconds`
- `jev.max_retries`
- `jev.retention_keep_newest` (S3 sidecar retention; default 5)

When `MLFLOW_ENABLED=true`, the service best-effort logs request runs, direct request artifacts, and OpenAI traces to the configured MLflow server. MLflow initialization is attempted at application import/startup when enabled, and request runs call the same initializer. If MLflow is down or unreachable, the API still completes normally and only emits warning logs. The MLflow client retries initialization on later requests after a fixed 60-second cooldown so transient failures do not disable logging for the lifetime of the worker.

The hosted server requires `MLFLOW_TRACKING_USERNAME` and
`MLFLOW_TRACKING_PASSWORD`. Deployment workflows read these values from GitHub
Secrets and add them to the existing per-environment `kubectl set env`
deployment command alongside the other service credentials. Use a shared
non-admin service account, not the MLflow admin account or Flask signing secret.

If the `hiap-meed` process or `hiap-meed` container that writes to MLflow does not have `git` installed, MLflow's GitPython integration may warn that Git SHA metadata is unavailable. This warning is about the MLflow client side in `hiap-meed`, not the MLflow server container. Setting `GIT_PYTHON_REFRESH=quiet` suppresses that warning. It does not install `git` or restore Git SHA capture; it only keeps logs quieter.

Current MLflow sync vs async behavior:

- request run lifecycle stays synchronous so runs still open and close deterministically
- tags, params, and metrics use MLflow async fluent logging when `MLFLOW_ASYNC_LOGGING_ENABLED=true`
- JSON and text artifact uploads stay synchronous because this helper path does not yet use a separate background queue

MLflow tagging notes:

- `MLFLOW_EXPERIMENT_NAME` groups runs by service, for example `hiap-meed`
- `MLFLOW_ENVIRONMENT` controls the run tag used to distinguish `dev`, `test`, and `prod` while all three write to the same hosted MLflow instance
- if `MLFLOW_ENVIRONMENT` is unset, the current implementation defaults it to `dev`

MLflow usage modes:

- Standard default: keep `MLFLOW_TRACKING_URI=https://mlflow-dev.openearth.dev` and write traces/artifacts to the shared hosted MLflow for all environments.
- Fully local fallback: run `docker compose up --build` and override `MLFLOW_TRACKING_URI=http://mlflow:5000`.
- Laptop + Kubernetes fallback: port-forward MLflow locally and override `MLFLOW_TRACKING_URI=http://localhost:5000`.

### Legal authority-scope sidecar (release-time)

Legal `authority_scope` for output-plan reports comes from a versioned S3 sidecar published beside the legal CSV, not from phrase matching and not from a per-report model call.

- Owner: legal/SSG data release process (same controlled location as `HIAP_MEED_LEGAL_S3_KEY`)
- Default prefix: `raw_data/cl_ssg/cl_ssg_legal_signals/release/v2/authority-scope/`
- Object name pattern: `authority-scope-v1-YYYYMMDDTHHMMSSZ.json`
- Report pods: `s3:GetObject` for the legal CSV and sidecar objects, plus `s3:ListBucket` scoped to the sidecar prefix; never write; never need `OPENROUTER_API_KEY`
- Release job: may `PutObject` a new sidecar when every record is one of the four valid pairs (`ai_classified` with `pending_human_review`, `human_accepted`, or `human_rejected`; or `human_classified` with `human_accepted`), the release covers every non-blocked CSV row, and source ETag is present. Publication uses a fresh object key and refuses to overwrite an existing sidecar. After read-back validation it may `DeleteObject` only older sidecars under that exact prefix while retaining the five newest. It must never delete the legal CSV or objects outside the prefix.
- Classification: generate with `uv run python -m app.scripts.generate_authority_scope_sidecar --output ...` using `OPENROUTER_API_KEY` and pinned Jev. A new Jev row is `ai_classified` + `pending_human_review`. Pending and rejected rows stay conservative `qualified` even when Jev's label and confidence would otherwise be broad.
- Human review: prepare an `authority-scope-review-v1` JSON file. Each decision is `accept`, `reject`, or `direct_classify` for one `country_code`, `action_id`, and `canonical_row_sha256`, with rationale, editor identity, and edit time. `direct_classify` also sets `chosen_label`. Apply it without calling Jev or editing the legal CSV:

  ```text
  uv run python -m app.scripts.generate_authority_scope_sidecar --apply-review --sidecar /tmp/authority-scope-v1.json --review /tmp/review.json --csv legal.csv --source-bucket bucket --source-key key --source-etag '"abc"' --output /tmp/authority-scope-v1-reviewed.json
  ```

  A hash, country, or action that does not match the current CSV row is rejected. Accept keeps the Jev label and provenance. Reject keeps them and does not unlock a broad scope. Direct classification stores the human label and audit facts and does not invent Jev probabilities or a model id. Publishing that file creates a new sidecar key and leaves the original Jev object in place until retention drops older versions.
- Publish: `uv run python -m app.scripts.generate_authority_scope_sidecar --publish --sidecar ...` validates the file and does not call Jev. `--review` may be passed at publish time instead of `--apply-review`.
- Evaluation: `uv run python -m app.scripts.evaluate_authority_scope_corpus` checks schema and row binding for every corpus row, including Piotr's paraphrase and negation cases. `--live` records model differences. `ssg_c40_0029` and `ssg_icare_0012` are recorded outcomes, not release blockers. Low confidence and structural conflicts stay deterministic report guards.
- Report metadata `authority_scope_classification` carries the two codes plus the safe scope and status. It does not include model reasoning, credentials, probabilities, editor identity, or S3 paths. CityCatalyst stores that object on `MeedActionReport` and the PDF prints a fixed status sentence from the codes. Chapter Markdown is not the source of that sentence.
- When a matching sidecar is missing, stale, low-confidence, missing ETag, or structurally conflicting, reports use conservative `qualified`/`unspecified` wording. Pending and rejected classifications do the same.

### 2. Install dependencies

From the `hiap-meed` directory:

```bash
uv sync
```

### 3. Run the API locally

You have two local options:

- Standard path: run `hiap-meed` while keeping `.env` pointed at the hosted dev MLflow
- Fully local path: use Docker Compose to run both `hiap-meed` and MLflow together on the same Docker network

Standard path:

- Keep the `.env` default `MLFLOW_TRACKING_URI=https://mlflow-dev.openearth.dev`
- Start the app with your preferred local workflow, for example `uv run python -m app.main` or plain Docker
- Use the hosted MLflow UI at `https://mlflow-dev.openearth.dev`

Fully local Docker Compose path:

```text
docker compose up --build
```

This local-only mode requires overriding `MLFLOW_TRACKING_URI=http://mlflow:5000` because `hiap-meed` and MLflow talk over the compose network.

Plain Docker:

```text
docker build -t hiap-meed .
docker run -it --rm -p 8000:8000 --env-file .env hiap-meed
```

Git Bash users can build the image and start the container with persisted logs
in one command:

```text
bash docker_startup.sh
```

To persist file logs and per-request artifacts on your machine under `logs/`
including `logs/requests/`, bind-mount the host logs directory to
`/app/logs` in the container. This matches the default `LOG_DIR=logs`.

Bash / Git Bash:

```text
docker run -it --rm -p 8000:8000 --env-file .env -v "$(pwd)/logs:/app/logs" hiap-meed
```

`cmd.exe`:

```text
docker run -it --rm -p 8000:8000 --env-file .env -v "%cd%\logs:/app/logs" hiap-meed
```

If you change `LOG_DIR` in `.env`, adjust the container target path so it
still matches `/app/<LOG_DIR>`.

Plain Docker without a bind mount is still valid, but then logs stay only
inside the container and disappear when the container exits.

```text
docker run -it --rm -p 8000:8000 --env-file .env hiap-meed
```

For plain Docker, keep the hosted default `https://mlflow-dev.openearth.dev` unless you intentionally want one of these overrides:

- fully local Compose-style MLflow: `MLFLOW_TRACKING_URI=http://mlflow:5000` only when the container joins the Compose network
- port-forwarded Kubernetes MLflow: use a host address reachable from the container, for example `http://host.docker.internal:5000` on Docker Desktop; `localhost` inside the container refers to that container

Verify the service:

- Health check: `curl http://localhost:8000/health`
- OpenAPI docs: `http://localhost:8000/docs`
- Standard MLflow UI: `https://mlflow-dev.openearth.dev`
- Local Compose MLflow UI: `http://localhost:5000`
- Prioritization endpoint: `POST /v1/prioritize`
- Output-plan report endpoint: `POST /v1/reports/output-plan`
- Explanation translation endpoint: `POST /v1/explanations/translate`
- Exclusion preview endpoint: `POST /v1/prioritize/exclusions/preview`

Reference-data endpoints:

- `GET /v1/cities/{locode}/attributes`
- `GET /v1/action-pathways?language=es&language=en`
- `GET /v1/cities/{locode}/action-policy-scores`
- `GET /v1/cities/{locode}/action-mitigation-feasibility-scores?country_code=CL`
- `GET /v1/cities/{locode}/climate-finance/feasibility?country_code=CL`
- `GET /v1/climate-finance/opportunities?country_code=CL&sector=stationary_energy&route=technical_assistance`
- `GET /v1/climate-finance/projects?country_code=CL&action_id=c40_0012`

These routes expose stable response fields rather than raw Global API payloads.
Callers choose domain scope such as city, country, language, action, sector, and
route. HIAP-MEED owns upstream URLs, technical query parameters, validation,
normalization, missing-release behavior, ordering, and post-filtering. The routes,
exclusion preview, prioritization, and output-plan generation call the same
existing data-client methods and shared selectors; processing workflows do not
call these HTTP routes. `select_prioritizable_actions()` defines the action
membership used by all four action consumers.
See [`../docs/MeedEndpoints.md`](../docs/MeedEndpoints.md) for the freshness
guarantee and the error contract. Complete example payloads are the executable
examples in `tests/unit/test_reference_data_examples.py`.

Where the reference-data rules live:

| Responsibility | Authoritative code |
| --- | --- |
| Caller-selectable parameters and HTTP errors | `app/modules/reference_data/api.py` |
| Public request and response fields | `app/modules/reference_data/models.py` |
| Public field mapping, localization, policy averages, and display-only ordering | `app/modules/reference_data/response_builders.py` |
| Prioritizable action membership: actions explicitly typed as mitigation | `app/services/action_pathways_api.py` (`select_prioritizable_actions`) |
| City, action, policy, mitigation, and financial Global API queries and missing-release behavior | Matching modules under `app/services/*_api.py` |
| Opportunity eligibility, current/monitor selection, priority, and limits | `app/services/climate_finance_opportunities_api.py` |
| Comparable-project country/action query and five-project limit | `app/services/climate_finance_projects_api.py` |

For deployed workloads, use the hosted MLflow URLs directly.

Example Kubernetes values:

- dev cluster service:
  - `MLFLOW_TRACKING_URI=https://mlflow-dev.openearth.dev`
  - `MLFLOW_EXPERIMENT_NAME=hiap-meed`
  - `MLFLOW_ENVIRONMENT=dev`
- test workload on the same dev cluster:
  - `MLFLOW_TRACKING_URI=https://mlflow-dev.openearth.dev`
  - `MLFLOW_EXPERIMENT_NAME=hiap-meed`
  - `MLFLOW_ENVIRONMENT=test`
- prod workload:
  - `MLFLOW_TRACKING_URI=https://mlflow-dev.openearth.dev`
  - `MLFLOW_EXPERIMENT_NAME=hiap-meed`
  - `MLFLOW_ENVIRONMENT=prod`

### API contracts

The repository includes strict public reference-data contracts in
`app/modules/reference_data/models.py`, plus the existing processing request and
additive-tolerant upstream response contracts in
`app/modules/prioritizer/models.py`.

Key models:

- Prioritization request: `PrioritizerApiRequest`
- Output-plan request: `CityActionReportApiRequest`
- Frontend city input row: `FrontendCityInput`
- Global city API response: `CityApiResponse`
- Global action pathways API response: `ActionPathwaysApiResponse`
- Global legal assessment API row: `ActionLegalAssessmentApiItem`
- Global policy alignment API response: `ActionPolicyScoresApiResponse`
- Public reference-data response models: `CityAttributesResponse`,
  `ActionPathwaysResponse`, `ActionPolicyScoresResponse`,
  `ActionMitigationScoresResponse`, `ActionFinancialScoresResponse`,
  `ClimateFinanceOpportunitiesResponse`, and `ClimateFinanceProjectsResponse`

Design note:

- Workflow POST bodies contain `requestData` and caller metadata with only
  `meta.requestId`.
  Callers no longer
  provide timestamps, endpoint names, service/provider labels, or record counts.
  Legacy fields in `meta` are temporarily ignored so this backend-only contract
  change does not require a coordinated frontend release.
- Every successful workflow and reference-data response contains server-owned
  `meta` with `requestId`, `generatedAtUtc`, and `totalRecords`. Workflow
  responses echo `meta.requestId`; reference-data GET responses use a
  server-generated ID.
- For the processing frontend contract, single-city and multi-city payloads both
  use `cityDataList`; single-city is represented as a list with one item.
- Boundary validation note: public domain payloads and response DTOs reject
  unexpected fields. The small workflow `meta` object and upstream/mock response
  DTOs remain additive-tolerant while validating the fields HIAP-MEED uses.
- Action API note: `ActionPathwaysApiResponse` now matches `GET /api/v1/action-pathways`
  with the backend-owned `lang=all` query. The action payload includes the fields used by the
  current prioritization flow and action-pathways client.
  The action client returns the full upstream catalog. The shared
  `select_prioritizable_actions()` function then keeps only actions explicitly
  typed as mitigation. The action GET, exclusion preview, prioritization, and
  output-plan enrichment all use that same set. Prioritization records the
  filtered count in fetch artifacts.
- Legal source note: legal assessments now come from the internal S3 legal
  classification CSV by default. The old public
  `GET /api/v1/action-legal-assessments?countryCode=...` path remains in code
  only as a deprecated guard and raises before making an HTTP request. Mock
  legal data is still available for local fixture-based tests.
- Current implementation note: exclusion preview and prioritization are separate flows. Exclusion preview resolves raw exclusion preferences into proposals for review, while prioritization consumes confirmed `excludedActionIds`. Prioritization uses a dedicated orchestrator for run-level artifact writing, while exclusion preview currently writes its request artifacts directly from the API layer.

### 4. Call the output-plan report endpoint

`POST /v1/reports/output-plan` generates one Markdown chapter bundle for one selected action in one city. The request must include:

- `requestData.locode`: the single city locode
- `requestData.actionId`: the selected action ID
- `requestData.language`: a non-empty list of requested report languages; currently `en` and `es` are supported. The backend normalizes this list to include canonical English first.
- `requestData.prioritizationSnapshot.request`: the full original `/v1/prioritize` request
- `requestData.prioritizationSnapshot.response`: the full `/v1/prioritize` response returned to the frontend

Snapshots stored before response metadata was introduced remain accepted; all
new `/v1/prioritize` responses include `meta`.

The endpoint validates that the requested city and action exist in the supplied prioritization snapshot before it fetches live enrichment data. Report languages are output choices: they do not need to be a subset of the original prioritization `requestedLanguages`. If they differ, response metadata keeps a limitation note because action explanations from the original ranking may not exist in every requested language. The endpoint remains stateless. CityCatalyst stores ranking request/response snapshots in `MeedRankSnapshot`; its backend sends the stored snapshot with each report request and persists generated reports in `MeedActionReport` ([`MeedApiService.ts`](../app/src/backend/MeedApiService.ts)). The earlier standalone prototype used browser local storage.

The backend uses the supplied prioritization snapshot as the ranking basis and refetches additional city/action/policy/legal/feasibility data where the prioritize response does not carry enough detail for report writing. It fetches a broader finance catalogue and screens up to five active candidates by country, sector, municipal eligibility, climate relevance, municipal application route, and compatibility with the selected action's finance route; the upstream opportunities catalogue does not currently provide action-specific matching, so the report labels these as opportunities to assess. The action's financial-feasibility sector is required for this lookup; when it is missing, the backend skips the opportunities request and records a data gap instead of returning cross-sector programmes. Closed programmes are excluded from the current list, but up to five are retained in a separate monitoring list when the catalogue marks them as annual, periodic, recurring, or sporadic. Expired, cancelled, and non-recurring closed entries are omitted. Comparable projects are filtered by the selected `actionId` and capped at five. Financial feasibility scores, opportunities, and projects each use a dedicated upstream service and an independent failure boundary. A missing or unavailable projects response therefore produces an empty projects list and a project-specific data gap without discarding successfully fetched opportunities, and the inverse applies when only the opportunities lookup fails. A report request still produces exactly one action plan; multiple plans should be requested as separate calls so each selected action gets isolated LLM context.

The Snapshot chapter starts with a prominent `**The ask:**` line. The backend derives that line from supplied action pathway, financial-feasibility, and legal-assessment facts so the wording stays defensible: for example, technical-assistance wording is used only when the finance route supports it, and unrestricted direct municipal-leadership wording is used only when a release-validated legal sidecar label supports `full_direct` authority. Missing, stale, low-confidence, or structurally conflicting authority-scope labels stay conservative (`qualified` / `unspecified`) and never fall back to English/Spanish phrase matching.

The reader-facing Markdown follows the report template and is written as a standalone report for non-technical municipal users. The eight canonical English chapters are generated concurrently from isolated chapter inputs. After all English chapters pass schema, source-reference, and language validation, one structured translation call translates the complete report into every additional requested language. The translation stage must preserve chapter order, facts, qualifications, Markdown structure, URLs, and source references while applying deterministic recurring terminology from `app/modules/prioritizer/translations.yaml`. URLs in chapter Markdown and limitations are replaced with chapter-specific placeholders before the LLM call and restored afterward, so URL destinations are not model-generated. Translation output that still fails validation after one internal retry returns HTTP `502` with `error_code=report_translation_validation_failed` and `retryable=false`; transient provider connectivity, rate-limit, or server failures return `error_code=report_translation_provider_unavailable`, `retryable=true`, and `Retry-After: 5`. The response `language` list contains canonical `en` first followed by the caller's deduplicated non-English languages, and response validation rejects incomplete language coverage. Snapshot uses a six-row signal table; City Fit uses the dedicated local-fit assessment, groups repeated uses of the same city indicator into one row, separates supporting and limiting conditions, adds a mixed-effects table only when an indicator has both contribution signs, retains source units, and omits indicators without a measured city value or non-neutral contribution; Policy Backing explains how the displayed excerpts are ordered and lists document, page, signal, and excerpt; Legal Mandate separates municipal and external roles and names the lead; Financing uses finance-specific evidence plus reader-ready legal delivery facts, and distinguishes current programmes, recurring programmes to monitor, and action-matched project precedents; and Where The Information Comes From separates public source references, rounded analyst figures, and plain-language data gaps. Official programme, document, agency, law, legal-citation, and place names remain in their source form. Report prose must not narrate backend preparation or describe information as supplied to a model. Missing substantive evidence is never filled from model knowledge.

Source links are rendered only when the corresponding upstream record supplies a public URL. Optional policy-evidence `link` values are preserved when returned upstream; the current action-policy mock does not include them. The current legal classification CSV provides `legal_reference_1` through `legal_reference_6` as citation labels but has no URL columns, so these legal references appear as plain source names. Adding legal links requires an upstream legal-data schema change rather than inferred or hard-coded URLs in `hiap-meed`.

Each English LLM chapter call uses an explicit strict JSON Schema and validates the returned JSON with Pydantic before building the canonical report. Invented source references are rejected. Omitted source references are restored from the assembled chapter input so public chapters keep the complete provenance set. A lightweight dominant-language check retries clearly wrong-language output once before failing closed. The batched translation call has its own strict schema and fails closed on missing languages, changed chapter order, wrong-language output, or changed URLs. Both report stages use standard OpenAI chat completions rather than the SDK's generic parsed-completion wrapper so MLflow autologging can serialize traces without `message.parsed` type warnings.

Output-plan admission control is local to each pod. At most `OUTPUT_PLAN_MAX_CONCURRENT_REPORTS` requests actively enrich and generate reports in one pod; later requests wait asynchronously without occupying FastAPI thread-pool workers or creating chapter workers. Each active production request uses up to eight concurrent English chapter calls followed by one translation call. A waiting request that exceeds `OUTPUT_PLAN_QUEUE_TIMEOUT_SECONDS` receives HTTP `429`. Kubernetes replicas remain independent, so additional pods increase total throughput without duplicating reports.

Frontend-facing content is `chapters[].title`, `chapters[].markdown`, and `chapters[].limitations` for the selected language. The frontend renderer must support standard Markdown tables, headings, numbered lists, and links, and should preserve chapter order. Chapter `source_refs`, response metadata, `source_context`, `chapter_inputs.json`, `report_context.json`, and MLflow artifacts are diagnostic/provenance surfaces and should not be rendered as report prose.

Freshness note: ranking replay is exact only when the frontend or CityCatalyst stores the input snapshot used for prioritization. If a report is generated from live data after the user changed inputs or upstream sources changed, the report may no longer match the original ranking run. Product/frontend should define staleness checks and warnings for changed data after prioritization; the backend exposes source metadata but does not persist or own that UX decision.

### 5. Call the prioritization endpoint

Run commands from a Bash shell (Git Bash, WSL, Linux, macOS).

Request body:

- The endpoint accepts `PrioritizerApiRequest` (see `app/modules/prioritizer/models.py`).
- Single-city and multi-city payloads both use `requestData.cityDataList`.
- Optional flag: `requestData.createExplanations` controls whether the post-ranking
  explanation stage is executed.
- `requestData.requestedLanguages` is a list of requested display languages. Supported values come from `app/modules/prioritizer/translations.yaml`; the backend always prepends canonical English (`en`) to the normalized response language list.
- The explanation stage generates one English batch from the curated ranking evidence, then makes one vocabulary-constrained translation call for all requested non-English languages.
- GPC sectors and subsectors, co-benefits, timeframes, feasibility components, finance routes, score labels, and legal verdict terms are localized deterministically from the shared catalogue. Official names remain in their source form.
- Every successful language batch must contain one non-empty explanation per ranked action and pass dominant-language validation; otherwise explanation generation fails open for that city.
- Response metadata reports `generated_languages` as the languages actually present in the returned explanation payload.

Exclusions:

- Exclusion preferences are previewed before ranking with `POST /v1/prioritize/exclusions/preview`.
- Preview input per city accepts `excludedSectorTags`, `excludedCoBenefitKeys`, and `excludedActionsFreeText`.
- `excludedSectorTags` must use only:
  - `stationary_energy`
  - `transportation`
  - `waste`
  - `ippu`
  - `afolu`
- `excludedCoBenefitKeys` must use only:
  - `air_quality`
  - `cost_of_living`
  - `habitat`
  - `housing`
  - `mobility`
  - `stakeholder_engagement`
  - `water_quality`
- Sector exclusions are deterministic from action sector metadata.
- Co-benefit exclusions are deterministic and propose actions where a selected co-benefit has negative `impact_numeric`.
- Free-text exclusions run only in the preview endpoint and only when `features.free_text_exclusions_enabled=true` and `models.free_text_exclusions.name` is configured in `llm_config.yaml`. The resolver keeps exact catalog action IDs only for clear matches and returns warnings for disabled, unmatched, or ambiguous input.
- When the free-text resolver returns unknown IDs, ambiguous matches, or blank reasons, the backend drops those rows, logs aggregate drop counts, stores dropped-row diagnostics in preview artifacts, and returns compact warnings to the frontend.
- Ranking accepts `excludedActionIds` per city. These confirmed IDs are authoritative; `/v1/prioritize` does not reinterpret raw exclusion preferences.
- `cityStrategicPreferenceSectors` on the ranking request must also use only:
  - `stationary_energy`
  - `transportation`
  - `waste`
  - `ippu`
  - `afolu`

Legal filtering:

- The hard filter now uses `verdictCategory` mapped from the internal S3 legal classification CSV.
- Actions with `verdictCategory="blocked"` are discarded before scoring.
- Missing `verdictCategory` does not hard-filter the action.
- The Feasibility legal component uses `verdictScore` directly.
- Missing `verdictScore` falls back to neutral `0.5`.

Score normalization policy:

- Each block computes named component values in `0..1`.
- Each block applies explicit internal weights that sum to `1.0`.
- Block score is the canonical weighted sum of those components (no run-relative max-normalization).
- For normalized components in this system, `0.5` is the neutral midpoint when a component is designed around beneficial vs harmful effects.
  - Example: the Alignment other-preference co-benefit component and missing Feasibility legal, mitigation, or financial rows use `0.5` as neutral.
  - By contrast, some one-sided components use `0.0` as the natural baseline because they measure absence of support rather than harmful effect, such as missing policy support or no preferred-sector match.

Impact block behavior (implemented):

- Impact reads action emissions targeting from `emissions`, including:
  - `sector_number`
  - `subsector_number` (**list** of subsector integers, even when only one subsector is covered)
  - `gpc_reference_number` (**list** of GPC refs in the mock/API schema)
  - `impact_text` (`very low`, `low`, `medium`, `high`, `very high`)
- Impact reads city emissions from the frontend request:
  - `requestData.cityDataList[].cityEmissionsData.gpcData[*].activities[*].activityType`
  - `requestData.cityDataList[].cityEmissionsData.gpcData[*].activities[*].totalEmissions`
  - The service normalizes each outer GPC key to `sector.subsector` and sums activity emissions at that true subsector level before scoring.
- `gpc_reference_number` remains stored as passive reference data, but the active Impact join now uses `sector_number + subsector_number[]`.
- `coBenefits[*]` now only carry co-benefit impact metadata (`impact_numeric`, optional relationship/text/methodology). They do not carry sector or GPC targeting fields.
- `ACTIVITY_DATA_LEVEL_MAPPING=false` keeps the new true subsector matching path.
- `ACTIVITY_DATA_LEVEL_MAPPING=true` calls the current activity-data stub, logs `not implemented`, and still returns the same subsector-level result.
- Negative `V.*` AFOLU inventory values remain valid request data, and Impact now scores them by absolute magnitude.
  - Matching for Impact uses `abs(totalEmissions)` for AFOLU `V.*`.
  - The reduction-share denominator also includes `abs(totalEmissions)` for AFOLU `V.*`.
  - Non-AFOLU subsectors still contribute only when the city inventory value is strictly positive.
  - This is intentional so AFOLU removals are not ignored, while non-AFOLU negative values still do not affect Impact scoring.
  - Net city emissions remain signed and can be negative, but the Impact denominator is a separate ranking-only metric.
  - In other words, Impact is not asking "what share of the city's net emissions could this action affect?"
  - It is asking something closer to "what share of the city's total climate-relevant emissions magnitude could this action affect?"
- Impact computes canonical score as:
  - `0.80 * reduction_share_of_city_emissions + 0.20 * timeline_score`
  - Timeline mapping: `<5 years -> 1.0`, `5-10 years -> 0.5`, `>10 years -> 0.0`, missing or unknown timeline `-> 0.5`
- Unknown `impact_text` values are rejected with `422` (raised during Impact scoring and surfaced by the API error handler).

Alignment block behavior (implemented):

- Alignment also reads `requestData.cityDataList[].cityStrategicPreferenceTimeframes` and compares it against each action's `timelineForImplementation`.
- `requestData.cityDataList[].cityStrategicPreferenceSectors[]` is validated against the same five supported sector tags used by the exclusion preview API.
- Allowed request values are `short`, `medium`, `long`, and `no_preference`.
- `no_preference` is mutually exclusive with the other values and is treated as a neutral `0.5` score across all actions.
- Multiple selected timeframes use the best match across selections, with `1.0` for exact match, `0.5` for adjacent, and `0.0` for far mismatch.
- Missing or unknown action timelines are treated as neutral `0.5` for this alignment component.
- Alignment now uses weights: `policy=0.75`, `sector=0.15`, `other=0.05`, `timeframe=0.05`.
- Alignment reads `requestData.cityDataList[].cityStrategicPreferenceCoBenefitKeys` directly from the request.
- The mapping output is constrained to the current action-catalog taxonomy:
  - `air_quality`, `cost_of_living`, `habitat`, `housing`, `mobility`, `stakeholder_engagement`, `water_quality`
- Other-preference scoring:
  - Only co-benefits selected by the city are scored.
  - The denominator is the city's resolved preferred co-benefit set for that request.
  - Each selected co-benefit reads the action's `impact_numeric` value in `-2..2`.
  - Upstream action payload validation enforces `coBenefits[*].impact_numeric` in `[-2, 2]` and rejects out-of-range values.
  - Missing co-benefit keys on the action are treated as `0`.
  - Co-benefits present on the action but not selected by the city do not affect this component.
  - The summed selected impacts are normalized into `0..1`, where `0.5` is neutral.
- With no selected co-benefit keys, Alignment uses a neutral `other_component_value = 0.5`.

Response fields:

- `results` (`array`): one entry per requested city.
  - `locode` (`string`)
  - `ranked_action_ids` (`string[]`): ordered action IDs.
  - `ranked_actions` (`array`): public ranking payload with one item per returned action.
    - `action_id` (`string`)
    - `rank` (`int`) uses competitive ranking (`1,2,2,4`) by `final_score` over the returned top-N slice
    - `final_score` (`float`)
    - `impact_score` (`float`)
    - `alignment_score` (`float`)
    - `feasibility_score` (`float`)
    - `evidence_summary` (`object`): compact explainability snapshot from hard-filter/impact/alignment/feasibility evidence; the feasibility section now keeps `feasibility_score` at the top level and groups details under `legal`, `mitigation_feasibility`, and `financial_feasibility`
    - `explanations` (`object`): optional explanation texts keyed by language code when `createExplanations=true`
  - `metadata` (`object`): request IDs, timings, counts, and hard-filter evidence.
  - `warnings` (`string[]`): human-readable explanation-generation warnings

Ranking details:

- Top-N selection is deterministic and uses this sort order:
  1. `final_score` desc
  2. tie-break by pillar scores in descending weight priority
  3. `action_id` asc as the final fallback
- Ranks are assigned after top-N truncation using competitive ranking (`1,2,2,4`).

Explanation stage behavior:

- Explanations are generated only when `requestData.createExplanations=true`.
- Explanations are generated from post-ranking evidence and do not change ranks.
- Explanation prompts are built from a fixed three-slot structure:
  1. impact driver from the top matched inventory subsector/share,
  2. alignment driver from policy and city-selected priorities,
  3. the single weakest feasibility component, or a supportive feasibility reason
     when feasibility is not a constraint.
- Explanation text intentionally avoids repeating the numeric score bars already
  returned on each ranked action.
- English is the canonical explanation language. Each non-English explanation is translated from that canonical batch, preserving its claims and caveats.
- The translation prompt receives exact source/target term pairs from `app/modules/prioritizer/translations.yaml`; recurring domain labels use the configured target value while full descriptive sentences are translated naturally.
- Official document, programme, agency, law, place, and action names remain in their source form.
- In response metadata, `generated_languages` is the response-level union of explanation languages actually returned across `ranked_actions[].explanations`.
- Explanations receive the selected `cityStrategicPreferenceCoBenefitKeys` directly.
- Each language batch must cover every ranked action. Dominant-language validation retries one clearly wrong-language batch once before failing the optional explanation stage open.
- The backend logs a warning if the final explanation prompt becomes unusually large.
- If explanation generation fails or times out, the endpoint fails open and
  returns normal ranking output with `explanations={}`.

### 6. Call the explanation translation endpoint

- The endpoint accepts the frontend envelope `ExplanationTranslationApiRequest`.
- `requestData.sourceLanguage` must be `en`.
- `requestData.targetLanguages` must contain only non-English languages fully configured in `app/modules/prioritizer/translations.yaml`; currently that means `es`.
- `requestData.rankedActions[*]` includes:
  - `actionId`
  - `canonicalExplanation`
- This separate endpoint remains stateless: the frontend sends canonical English explanations it wants translated. The normal prioritization explanation flow uses the same translation service internally after canonical English generation, retries invalid translation output once, and retains English explanations with a warning if translation still fails.
- The LLM receives English source terms and exact target terms from the shared catalogue. It must preserve official names and use catalogue terminology instead of inventing recurring labels.
- Returned rows must cover every requested action and language and pass dominant-language validation.
- The endpoint returns only the requested target-language translations, not the original English text.

Example exclusion preview request for `POST /v1/prioritize/exclusions/preview` (illustrative values):

```json
{
  "meta": {
    "requestId": "1234567890"
  },
  "requestData": {
    "cityDataList": [
      {
        "locode": "CL IQQ",
        "excludedSectorTags": ["waste"],
        "excludedCoBenefitKeys": ["air_quality"],
        "excludedActionsFreeText": "Do not include new fossil fuel-based infrastructure"
      }
    ]
  }
}
```

Example exclusion preview response:

```json
{
  "results": [
    {
      "locode": "CL IQQ",
      "proposedExcludedActions": [
        {
          "actionId": "c40_0029",
          "actionName": "Waste-to-energy plant",
          "reasons": ["Action belongs to excluded sector(s): waste"],
          "matchedBy": ["sector"]
        }
      ],
      "exclusionSummary": {
        "totalProposed": 1,
        "byReasonType": {
          "sector": {
            "count": 1,
            "actionIds": ["c40_0029"]
          }
        }
      },
      "warnings": []
    }
  ],
  "meta": {
    "requestId": "1234567890",
    "generatedAtUtc": "2026-08-19T10:00:00Z",
    "totalRecords": 1
  }
}
```

Example ranking request after review:

```json
{
  "meta": {
    "requestId": "1234567890"
  },
  "requestData": {
    "requestedLanguages": ["en"],
    "topN": 20,
    "createExplanations": false,
    "cityDataList": [
      {
        "locode": "CL IQQ",
        "countryCode": "CL",
        "populationSize": 125000,
        "excludedActionIds": ["c40_0029"],
        "cityStrategicPreferenceSectors": ["transportation"],
        "cityStrategicPreferenceTimeframes": ["short", "medium"],
        "cityStrategicPreferenceCoBenefitKeys": ["air_quality", "mobility"],
        "cityEmissionsData": {
          "inventoryYear": null,
          "gpcData": {}
        }
      }
    ]
  }
}
```

Illustrative ranking response (one returned action and one legally removed action):

```json
{
  "results": [
    {
      "locode": "CL IQQ",
      "ranked_action_ids": ["c40_0010"],
      "ranked_actions": [
        {
          "action_id": "c40_0010",
          "rank": 1,
          "final_score": 0.7561,
          "impact_score": 0.88,
          "alignment_score": 0.62,
          "feasibility_score": 0.59,
          "evidence_summary": {
            "impact": {
              "impact_block_score": 0.88,
              "matched_city_subsector_keys_count": 1
            },
            "feasibility": {
              "feasibility_score": 0.59,
              "legal": {
                "assessment_present": true,
                "verdict_category": "conditional",
                "component_score": 0.5,
                "component_source": "verdict_score",
                "ownership_category": "enabled",
                "ownership_score": 1.0,
                "ownership_description": {
                  "en": "Municipality has explicit legal authority to act directly.",
                  "es": "El municipio cuenta con competencia legal expresa para actuar de forma directa."
                },
                "restrictions_category": "conditional",
                "restrictions_score": 0.5,
                "restrictions_description": {
                  "en": "Moderate legal risk; may require prior authorization or face potential legal challenge.",
                  "es": "Riesgo juridico moderado; puede requerir autorizacion previa o enfrentar un eventual desafio judicial."
                },
                "legal_justification": {
                  "en": "English legal reasoning text from the legal classification source.",
                  "es": "Texto de razonamiento juridico en espanol desde la fuente de clasificacion legal."
                },
                "legal_references": ["Ley 18.695 (LOCM) - BCN"]
              },
              "mitigation_feasibility": {
                "component_score": 0.78,
                "component_source": "action_mitigation_feasibility_score"
              },
              "financial_feasibility": {
                "component_score": 0.6,
                "route": "needs technical assistance",
                "reason": "Capacity is the constraint, not money; needs technical assistance."
              }
            }
          },
          "explanations": {}
        }
      ],
      "removed_actions": [
        {
          "action_id": "c40_0013",
          "action_name": "Electrify public bus fleets",
          "removal_reason": "legal_verdict_blocked",
          "removal_source": "legal_hard_filter",
          "legal": {
            "verdict_category": "blocked",
            "verdict_score": 0.0,
            "ownership_description": {
              "en": "Authority belongs to another level of government; municipality cannot act alone.",
              "es": "La competencia pertenece a otro nivel de gobierno; el municipio no puede actuar por si solo."
            },
            "restrictions_description": {
              "en": "There is a legal prohibition/restriction, or legal reform is needed.",
              "es": "Existe una prohibicion o restriccion legal, o se requiere una reforma legislativa."
            },
            "legal_justification": {
              "en": "English legal reasoning text.",
              "es": "Texto de razonamiento juridico en espanol."
            },
            "legal_references": ["Ley 18.695 (LOCM) - BCN"]
          }
        }
      ],
      "warnings": [],
      "metadata": {
        "internal_request_id": "d1db6269-4cf9-4d62-8f4c-8f4ce631fbd2",
        "frontend_request_id": "1234567890",
        "locode": "CL IQQ",
        "weights": {
          "impact": 0.55,
          "alignment": 0.22,
          "feasibility": 0.23
        },
        "timings": {
          "fetch_city": 0.001,
          "fetch_actions": 0.001,
          "validate_weights": 0.0,
          "hard_filter": 0.0,
          "impact": 0.0,
          "alignment": 0.0,
          "feasibility": 0.0,
          "final_scoring": 0.0
        },
        "counts": {
          "total_actions": 2,
          "valid_actions": 1,
          "discarded_excluded": 0,
          "discarded_legal": 1,
          "ranked_actions": 1
        }
      }
    }
  ],
  "meta": {
    "requestId": "1234567890",
    "generatedAtUtc": "2026-08-19T10:00:01Z",
    "totalRecords": 1
  }
}
```

When actions are removed before ranking, the prioritization response includes
them in `removed_actions` for frontend display. Legally blocked rows include a
`legal` object with the same public legal detail fields used by ranked actions.
`ownership_description`, `restrictions_description`, and `legal_justification`
are objects keyed by available language code (for example, `en` and `es`), and
`legal_references` remains a list.
The diagnostic `metadata.hard_filter_evidence_by_action_id` map remains
available for artifact/debug views.

Common validation errors:

- Missing request body -> HTTP `422`.
- Missing `requestData.cityDataList` or empty `cityDataList` -> HTTP `422`.
- Missing `locode` or empty `locode` in a city entry -> HTTP `422`.

Note: city, action, policy-score, mitigation-feasibility, and financial-feasibility clients resolve to `mock` (file-backed) or `api`. The legal client resolves to `s3` by default, still supports `mock`, and keeps `api` only as a deprecated failure path. The city client uses synchronous HTTP for `GET /api/v0/city_attributes/{locode}`. The action client uses `GET /api/v1/action-pathways?lang=all` so the returned catalog includes every available upstream localization plus fetch metadata. The shared action selector then keeps only actions explicitly typed as mitigation for the action GET, exclusion preview, prioritization, and output-plan enrichment; prioritization records fetched-versus-kept counts and missing action types in the `fetch_actions` artifacts. The legal client downloads the private CSV configured by `HIAP_MEED_LEGAL_S3_BUCKET` and `HIAP_MEED_LEGAL_S3_KEY`, parses multiline CSV fields, and maps rows into the existing legal assessment contract. Legal S3 fetch failures are fail-closed: missing credentials, access denial, missing bucket/key, or S3 connectivity errors return HTTP `503` with a specific upstream dependency error rather than ranking with neutral legal defaults. Policy scores use `GET /api/v1/cities/{locode}/action-policy-scores`. Mitigation feasibility uses `GET /api/v1/cities/{locode}/action-mitigation-feasibility-scores?country_code=...`; 404 or missing rows are treated as neutral `0.5` in scoring. Financial feasibility uses `GET /api/v1/cities/{locode}/climate-finance/feasibility?country_code=...`; its public response retains missing scores as `null`, while prioritization applies its existing neutral fallback internally. Output-plan generation calls the opportunities and projects catalogues through separate services for capped reader-facing detail, so either optional catalogue can fail without clearing data returned by the other. The API-backed clients default to `api`, except legal which defaults to `s3`. The shared `CCGLOBAL_API_BASE_URL` defaults to `https://ccglobal.openearth.dev` for local/dev use; the hiap-meed Kubernetes deployment manifests configure it per environment, with dev using `https://ccglobal.openearth.dev` and test/prod using `https://api.citycatalyst.io/`. If that host mapping changes, update both the runtime config and the hiap-meed deployment manifests together. The shared upstream HTTP path also includes simple retries for transient failures, explicit timeout config, and route-level `404/502/503/504` error mapping. Upstream response DTOs are intentionally additive-tolerant right now: they ignore unexpected extra fields while still validating the fields the pipeline depends on. FastAPI runs synchronous routes in a threadpool, so the event loop stays free to handle concurrent requests. Legal fetch artifacts include S3 source metadata such as the logical `s3:GetObject legal classification CSV` operation, requested country code, object key suffix, ETag, and S3 `LastModified` timestamp when available after a successful legal fetch.

### 7. Logging and artifacts

The service writes:

- Console logs (stdout/stderr)
- File logs at `LOG_DIR/app.log`
- Optional local per-request artifacts at:
  - `LOG_DIR/requests/prioritization/{UTC_TIMESTAMP}Z_{internal_request_id}/`
  - `LOG_DIR/requests/exclusion_preview/{UTC_TIMESTAMP}Z_{internal_request_id}/`
  - `LOG_DIR/requests/city_action_report/{UTC_TIMESTAMP}Z_{internal_request_id}/`
- Direct MLflow artifacts on the active request run when `MLFLOW_ENABLED=true`
- Local request artifact folders only when `LOCAL_ARTIFACTS_ENABLED=true`

Fetch-step artifacts record the active data source for each upstream/mock dependency. API-backed fetches include upstream request metadata such as endpoint templates, resolved URLs, request keys, HTTP status codes, and upstream timestamps when available. Mock-backed fetches include the resolved `mock_file_path` plus the relevant request key such as `requested_locode` or `requested_country_code`.

To disable `app.log` file writes (for example, during tests), set `LOG_FILE_ENABLED=false`.

What `app.log` contains:

- Service startup and runtime logs
- Endpoint activity (for example health checks and prioritization completion)
- Validation errors and unexpected exceptions with stack traces
- High-level pipeline milestone logs (fetch counts, hard-filter counts, completion)
- Cross-request aggregated application logs (a plain file handler, without automatic rotation)

What each local request run folder contains:

- `summary.jsonl`: one JSON line per high-level pipeline event for that request
- `NNN_<step>.json`: concise per-step detail files (fetch, filter, score, response summary)
- Impact step details include true subsector matching diagnostics plus the `ACTIVITY_DATA_LEVEL_MAPPING` flag/stub metadata.
- `response_full.json`: full API response payload for that request
- `input_snapshot.json`: reproducibility-critical request inputs
- `manifest.json`: run-level index of generated files, key counts, and pointers for top-ranked rows vs full evidence files
- Event metadata such as timestamp, request ID, event index, event/step type, and payload
- `request_kind`: included in summary events, detail files, and manifests so artifacts can be filtered by API type
- `event_index` is shared between a summary event and its matching detail file, so `summary.jsonl` and `NNN_<step>.json` are directly pairable
- Timing/count summaries plus request-scoped traceability in a single run directory
- When MLflow is enabled, it uses the same default relative artifact paths as the optional local request folder so both outputs keep one consistent hierarchy
- Prioritization request folders additionally include:
  - `llm/explanations_io.json`: explanation-stage LLM request/response artifact (only when explanations are generated successfully)
  - `llm/explanations/en_prompt.txt`: rendered canonical English explanation prompt (only when explanations are generated successfully)
  - `llm/explanation_translations_prompt.txt`: rendered batched translation prompt when non-English languages are requested
  - `llm/explanations_error.json`: explanation-stage failure artifact with request context and error (only when explanation generation fails)
- Prioritization explanation artifacts and response metadata record canonical English, normalized requested languages, and generated languages actually returned in the response.
- Explanation translation request folders additionally include:
  - `llm/explanation_translations_io.json`
  - `llm/explanation_translations_prompt.txt`
- Explanation translation artifacts record the source language contract, requested target languages, and any LLM language-check warnings.
- Output-plan report request folders additionally include:
  - `report_context.json`: normalized context for the selected city/action report
  - `chapter_inputs.json`: the isolated per-language, per-chapter inputs retained for diagnostics, including internal guardrails not rendered as report prose
  - `llm/output_plan_io.json`: output-plan LLM request/response diagnostics, or a skipped marker when `debugContextOnly=true`
  - `llm/en/<chapter>_prompt.txt`: rendered prompt for each canonical English chapter
  - `llm/report_translation_prompt.txt`: one rendered full-report translation prompt when non-English languages are requested
  - `output_plan.<language>.md`: one reader-friendly concatenated Markdown report per generated language
- For the direct other-preference feature, the `alignment` step detail includes evidence such as `resolved_preferred_co_benefits`, `matched_preferred_co_benefits`, and mapping source fields
- The active request flow does not emit dedicated LLM prompt/response artifact files for Alignment because direct co-benefit selections are deterministic
- Exclusion preview step-detail artifacts keep the city-level diagnostics, including:
  - the selected exclusion inputs for that city
  - free-text exclusion LLM resolution and validation diagnostics when applicable
  - dropped-row diagnostics for unknown IDs, ambiguous matches, and empty reasons inside the free-text exclusion validation payload
- Current implementation note:
  - prioritization artifacts are assembled from the orchestrator layer
  - output-plan report artifacts are assembled from the report API layer
  - exclusion preview artifacts are currently assembled from `api.py`
  - the folder structure is already split by request kind, but the internal ownership is not yet symmetrical

Inspect logs:

```bash
tail -f logs/app.log
```

```bash
ls -1 logs/requests/
```

```bash
ls -1 logs/requests/prioritization/
```

```bash
ls -1 logs/requests/exclusion_preview/
```

Typical per-request artifact events:

- `fetch_city.completed`
- `fetch_actions.completed`
- `fetch_action_policy_scores.completed`
- `validate_weights.completed`
- `hard_filter.completed`
- `pillar_scores.completed`
- `final_scoring.completed`
- `run_summary.completed`
- `response_summary.completed`

### 8. Docker

For local development, the normal path is to keep `hiap-meed` pointed at the hosted dev MLflow. Docker Compose remains available when you want the whole stack, including MLflow, fully local.

Docker Compose:

From the `hiap-meed` directory:

```text
docker compose up --build
```

This starts:

- `hiap-meed` on `http://localhost:8000`
- `mlflow` on `http://localhost:5000`

Before using this path, override `MLFLOW_TRACKING_URI=http://mlflow:5000` in `.env` or the container environment.

The compose file intentionally runs MLflow with permissive `--allowed-hosts "*"` because this setup is for local development only.

The compose file already bind-mounts `./logs` to `/app/logs`, so `app.log` and optional local request artifacts persist on your machine under `logs/`.
MLflow keeps its own SQLite metadata store and artifact store in its own named Docker volume. `hiap-meed` does not share that filesystem; it talks to MLflow only through `MLFLOW_TRACKING_URI`, which is the same tracking API contract used by the hosted MLflow deployment.

If you change `LOG_DIR` in `.env`, update the `hiap-meed` volume mount in `compose.yaml` so it still matches `/app/<LOG_DIR>`.

Plain Docker:

```text
docker build -t hiap-meed .
docker run --rm -p 8000:8000 --env-file .env -v "$(pwd)/logs:/app/logs" hiap-meed
```

Notes for plain Docker:

- keep `LOG_DIR=logs` so the bind mount writes `app.log` and optional local request artifacts into the local `logs/` folder
- for a host-side `kubectl port-forward -n default svc/mlflow-service-dev 5000:5000`, use a host address reachable from the container (for example `host.docker.internal` on Docker Desktop), with the port-forward listening on an interface reachable from Docker; use `localhost:5000` only for a host-run Python process
- otherwise, keep the standard hosted value `MLFLOW_TRACKING_URI=https://mlflow-dev.openearth.dev`
- if you change `LOG_DIR`, update the bind mount so it still maps your host log folder to `/app/<LOG_DIR>`

The Docker image includes both `app/` and `data/`, so mock payloads under
`data/mock` are available in-container at `/app/data/mock`.
Keep these fixtures while the supported `mock` data sources and tests depend on them.

If you previously ran the older local setup that shared an MLflow data volume with `hiap-meed`, reset the local MLflow state once before retesting:

```text
docker compose down -v
docker compose up --build
```

## Testing

From the `hiap-meed` directory:

```bash
uv run pytest -c pytest.ini -m "not external"
```

CI runs this command. Tests marked `external` call live services; run them with
`uv run pytest -c pytest.ini -m external` only when you have credentials.

Pytest forces `MLFLOW_ENABLED=false` during test collection so local or CI test
runs do not write hosted MLflow runs even if the surrounding shell has MLflow
enabled.

For deterministic output-plan inspection, post
`data/mock/output_plan_request_mock.json` to `POST /v1/reports/output-plan` with
`debugContextOnly` set to `true`.
That mode skips the report LLM calls but still refetches context through the
configured data clients, so set the six `HIAP_MEED_*_DATA_SOURCE` switches
(city, action pathways, legal, policy scores, mitigation feasibility, financial
feasibility) to `mock`. `output_plan_grouped_city_fit_request_mock.json` selects
`icare_0121` and reproduces the grouping of a repeated city indicator (poverty
rate) into one City Fit row.

Convention checks, from the repository root:

```bash
python3 tools/ruff_ratchet.py hiap-meed
```

This needs `uvx`. Agents also run `uv run pytest tests/unit/agent_conventions.py`
from this directory, plus the base-comparison checks described in the root
[`AGENTS.md`](../AGENTS.md). `agent_conventions.py` is excluded from ordinary
pytest discovery.

## Deployment

- `.github/workflows/hiap-meed-develop.yml` deploys to dev on a push to `develop`; on pull requests to `develop` it runs the checks without deploying.
- `.github/workflows/hiap-meed-test.yml` deploys to test on a push to `main`.
- `.github/workflows/hiap-meed-tag.yml` deploys to prod on a `vX.Y.Z` tag.

## Operational notes

- The legal dataset fetch must succeed for ranking to run: a failed S3 fetch stops the request with an upstream error instead of ranking with neutral legal defaults. After a successful fetch, an action with no legal row is not blocked and gets the neutral `0.5` legal component.
- The action catalogue request sends no `limit`, so it relies on the Global API default `limit` of 500 rows.
- MLflow logging fails open, but run open/close and artifact uploads are synchronous, so a slow or unreachable tracking server adds request latency, bounded by the `MLFLOW_HTTP_REQUEST_*` timeout and retry settings.
- Routes are synchronous `def` handlers that FastAPI runs in its threadpool, which matches the synchronous data clients. If the data clients become async, convert the orchestrator, the report path and the routes to `async def` end to end.
