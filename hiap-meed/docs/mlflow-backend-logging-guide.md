# MLflow Backend Logging Guide

This guide describes the current CityCatalyst pattern for adding MLflow logging to backend services.

The synchronous reference implementation lives in `hiap-meed`. Climate Advisor also integrates MLflow, using task-local run IDs and async I/O helpers for concurrent service flows. Services should align telemetry while choosing a lifecycle suited to their concurrency model. HIAP-MEED example paths below are relative to `hiap-meed/`.

## Purpose

Use this guide when a backend service needs to log any of the following to the shared MLflow instance:

- request-level runs
- LLM traces
- service-specific artifacts
- request parameters and summary metrics

For now, the canonical example implementation is:

- helper module: `app/utils/mlflow_logging.py`
- artifact bridge: `app/utils/artifacts.py`
- request integrations: `app/modules/prioritizer/api.py`

## Scope Split

This guide is about MLflow client-side integration inside a backend service.

It is not the guide for:

- running the MLflow server
- Kubernetes deployment of MLflow
- PVC or storage operations
- CORS or ingress setup

Those belong in the separate `mlflow` repository, which is not included in this checkout.

## Current Shared Defaults

Defaults configured in the checked-in HIAP-MEED and Climate Advisor deployment manifests (not verification of deployed infrastructure):

- tracking URI: `https://mlflow-dev.openearth.dev`
- one shared backend for multiple services
- environment separation via run tags, not separate backends

Recommended baseline env vars:

```env
MLFLOW_ENABLED=true
MLFLOW_TRACKING_URI=https://mlflow-dev.openearth.dev
MLFLOW_TRACKING_USERNAME=<service-user>
MLFLOW_TRACKING_PASSWORD=<service-password>
MLFLOW_EXPERIMENT_NAME=<service-name>
MLFLOW_ENVIRONMENT=dev
GIT_PYTHON_REFRESH=quiet
MLFLOW_ASYNC_LOGGING_ENABLED=true
```

Recommended meanings:

- `MLFLOW_ENABLED`: master on/off switch for MLflow logging; the helper defaults to `false` when unset
- `MLFLOW_TRACKING_URI`: shared MLflow backend URL
- `MLFLOW_TRACKING_USERNAME`: shared non-admin service-account username
- `MLFLOW_TRACKING_PASSWORD`: matching password; keep real values out of Git
- `MLFLOW_EXPERIMENT_NAME`: service experiment; defaults to `hiap-meed` in HIAP-MEED and `Clima` in Climate Advisor
- `MLFLOW_ENVIRONMENT`: run tag, normally `dev`, `test`, or `prod`; HIAP-MEED defaults to `dev`
- `GIT_PYTHON_REFRESH=quiet`: suppresses GitPython warnings when the service runtime has no `git` executable
- `MLFLOW_ASYNC_LOGGING_ENABLED`: enables async logging for tags, params, and metrics where supported

For Kubernetes deployments, store the credentials in GitHub Secrets and follow
the service's established credential-injection pattern. HIAP-MEED and Climate
Advisor add them through their existing `kubectl set env` deployment commands.
Never put a real password in a manifest, example file, container image, or
README.

For bounded request-path overhead, also configure the MLflow SDK HTTP settings. HIAP-MEED manifests set `MLFLOW_HTTP_REQUEST_TIMEOUT=10`, `MLFLOW_HTTP_REQUEST_MAX_RETRIES=1`, `MLFLOW_HTTP_REQUEST_BACKOFF_FACTOR=1`, and `MLFLOW_HTTP_REQUEST_BACKOFF_JITTER=0`; Climate Advisor uses a timeout of `3`. Fail-open handling still waits for synchronous calls to return or time out.

## What To Log

Every service should aim to log the same basic layers:

1. One request-level run
2. Optional nested sub-runs when one request fans out into meaningful child units
3. Request tags for filtering and grouping
4. Request params for stable input metadata
5. Request metrics for counts, durations, and warning totals
6. Request artifacts for richer debugging payloads
7. LLM traces when the service calls OpenAI

Recommended request-level tags:

- `service`
- `environment`
- `request_kind`
- `endpoint`
- `frontend_request_id` when available
- `internal_request_id` when available

Recommended request-level params:

- source configuration choices
- top-level request counts
- feature flags that affect behavior

Recommended metrics:

- durations
- item counts
- warnings count
- output counts

## Artifact Guidance

Use MLflow artifacts for rich per-request payloads that would be too noisy as tags or params.

Good candidates:

- request snapshots
- response snapshots
- structured debug payloads
- LLM prompt and output payloads
- service-specific diagnostics

Keep artifact naming stable and simple. Prefer predictable names like:

- `input_snapshot.json`
- `response_full.json`
- `llm/<step>_io.json`
- `llm/<step>_prompt.txt`

HIAP-MEED’s `ArtifactWriter` forwards JSON/text artifacts to the active MLflow run independently of `LOCAL_ARTIFACTS_ENABLED`, which only controls local file writes. Its local layout is `LOG_DIR/requests/<request_kind>/<UTC timestamp>Z_<request_id>/`; `write_manifest` also uploads the buffered `summary.jsonl`.

The exact artifact contents can remain service-specific. Alignment matters more than identical payload schemas.

## Reference Pattern

The current `hiap-meed` helper exposes a best-effort wrapper:

- initialize MLflow at application import/startup, then reuse successful initialization per process
- fail open if MLflow is unavailable; request runs retry initialization after a 60-second cooldown following an initialization failure
- wrap request code in a run context manager
- log tags, params, and metrics through one helper module
- log JSON and text artifacts through one helper module

Recommended shape:

```python
from app.utils.mlflow_logging import log_json_artifact, log_metrics, start_run

with start_run(
    run_name="my_request",
    tags={
        "service": "my-service",
        "environment": "dev",
        "request_kind": "example",
        "endpoint": "/v1/example",
    },
    params={
        "records": 10,
    },
):
    result = run_business_logic()
    log_metrics({"records": 10, "warnings": 0})
    log_json_artifact("response_full.json", result)
```

## Error Handling Rules

MLflow logging must never break the service's main response path.

Follow these rules:

- initialize MLflow once and fail open
- swallow MLflow logging failures with warnings
- always close runs with a context manager
- keep run lifecycle synchronous

The current `hiap-meed` helper already follows this rule:

- normal request errors should still close the run
- MLflow logging failures should not crash the endpoint

## Sync vs Async

Current recommended split:

- synchronous: run open and run close
- async where supported: tags, params, metrics
- synchronous for now: JSON and text artifact uploads

Reason:

- run lifecycle should stay deterministic
- async tags, params, and metrics reduce request-path overhead
- artifact uploads are still easier to reason about synchronously unless a service introduces a dedicated background queue

The split above describes HIAP-MEED. Async handlers should use task-local run ownership and await blocking telemetry I/O through worker threads, as Climate Advisor does with `async_start_run` and `run_mlflow_io` in `climate-advisor/service/app/utils/mlflow_logging.py`. Its helper uses explicit run IDs rather than fluent active-run state. See `climate-advisor/README.md` for its lifecycle and cancellation contract.

## LLM Tracing

If a service uses OpenAI, keep the OpenAI client setup centralized and initialize MLflow before those calls happen.

In `hiap-meed`, that pattern is:

- `app/services/openai_client.py`
- `app/utils/mlflow_logging.py`

## Naming Conventions

To keep the shared backend readable, use consistent naming.

Recommended run naming:

- request run: `<request_kind>_request`
- nested child run: `<request_kind>_<scope>_<identifier>`

Examples from `hiap-meed`:

- `prioritization_request`
- `prioritization_city_<locode>`
- `exclusion_preview_request`

## Where To Put The Code

For now, if a service implements this pattern independently, keep the pieces separated:

- MLflow helper functions in one utility module
- OpenAI client setup in one service module
- service-specific artifact building close to the service logic
- route or orchestration code responsible only for choosing what to log

Do not scatter raw `mlflow.*` calls across many files if you can avoid it.

## Future Direction

HIAP-MEED and Climate Advisor currently maintain separate helper implementations. There is no shared backend logging package in this checkout. A future consolidation should preserve Climate Advisor’s task-local concurrency and async cleanup behavior:

1. move the generic helpers out of `hiap-meed`
2. create one shared package or shared module for backend logging
3. keep this guide as the integration contract for all services

## Related Files

Current implementation references:

- `hiap-meed/app/utils/mlflow_logging.py`
- `hiap-meed/app/utils/artifacts.py`
- `hiap-meed/app/modules/prioritizer/api.py`

Additional in-repository integration references:

- `climate-advisor/service/app/utils/mlflow_logging.py`
- `climate-advisor/README.md`
- `hiap-meed/tests/unit/test_mlflow_logging.py`

Server-side documentation lives in the separate `mlflow` repository (`README.md` and `k8s/` there); these are not paths in this monorepo.
