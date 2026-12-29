# HIAP Brazil v3 (scaffold)

FastAPI scaffold for the Brazil v3 climate-action prioritization service (CC-1023). It keeps the three pillars (impact, alignment, feasibility) and the `region` x `methodology` modularity proposed in `hiap-meed/docs/modular-hiap-architecture-rfc.md`.

> **Scaffold only.** The methodology is still being defined by the Data team and C40. All rankings are fictitious mock data. Responses carry `meta.mock: true` and `meta.methodologyStatus: "scaffold"`, and the service logs a warning about it. Do not use the output for decisions.

## Layout

```text
app/
  main.py          FastAPI app (/, /health)
  registry.py      (region, methodology, version) -> pipelines; modality selects the pipeline
  api/             POST /v1/prioritize, error shaping, request/response models
  shared/          contracts + minimal scoring kernel (weights, weighted sum, tie-break)
  methodologies/   ccc/v1: hard filter, 3 pillar stubs, final scoring, mitigation + adaptation pipelines
  regions/BR/      placeholder config.yaml, mock fixtures, source adapter
tests/             unit + conformance
```

Both modalities use the same three pillars only as a scaffold assumption; adaptation may need different ones.

## Install

```bash
cd hiap-brazilv3
uv sync
cp .env.example .env   # optional; never commit .env
```

## Run

```bash
uv run python -m app.main
```

```bash
curl -X POST localhost:8000/v1/prioritize -H 'content-type: application/json' \
  -d '{"meta":{"requestId":"demo-1"},"requestData":{"region":"BR","methodology":"ccc","methodologyVersion":"v1","modality":"mitigation"}}'
```

`requestData` has two layers:

- Common fields validated by the service: `region`, `methodology`, `methodologyVersion`, `modality` (unknown top-level fields are rejected).
- `inputs`: a free object. After the combination is resolved, the registered adapter validates it strictly with its own model. Missing, mistyped or unexpected fields return HTTP 422 with `detail.error.code = "invalid_inputs"` and the per-field errors. The BR scaffold accepts no inputs.

Unsupported combinations return HTTP 422 with `detail.error.code = "unsupported_combination"`; `modality` is listed in the details only when it is the reason.

Each registration (`RegisteredCombination`) supplies its own `inputs_model` and its own `load_config`, so a methodology's server-owned settings are validated against its own model, and unknown settings are rejected.

## Environment variables

See `.env.example`: `API_HOST`, `API_PORT`, `LOG_LEVEL`, `LOG_FILE_ENABLED`, `LOG_DIR`.

`LOG_LEVEL` is capped at `WARNING` (so `ERROR`/`CRITICAL` behave like `WARNING`) while the methodology is a scaffold, because the scaffold warnings must stay visible.

At `INFO`, a `GET /health` request that returns `200` is silent. Uvicorn still logs failures, query strings and other paths. Set `LOG_LEVEL=DEBUG` to see the health handler message.

## Test

```bash
uv run pytest
```
