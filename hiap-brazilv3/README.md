# HIAP Brazil v3 (scaffold)

FastAPI scaffold for the Brazil v3 climate-action prioritization service (CC-1023). It serves `POST /v1/prioritize` with three pillars (impact, alignment, feasibility) and pipelines selected by `region` x `methodology`. No other service calls it yet.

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

Requires Python 3.12 or newer and `uv`.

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

- Common fields validated by the service: `region`, `methodology`, `methodologyVersion`, `modality` (unknown fields within `requestData` are rejected).
- `inputs`: a free object. After the combination is resolved, the registered adapter validates it strictly with its own model. Missing, mistyped or unexpected fields return HTTP 422 with `detail.error.code = "invalid_inputs"` and the per-field errors. The BR scaffold accepts omitted `inputs` or `{}` and rejects any input field.

Unsupported combinations return HTTP 422 with `detail.error.code = "unsupported_combination"`; `modality` is listed in the details only when it is the reason.

Each registration (`RegisteredCombination`) supplies its own `inputs_model` and its own `load_config`, so a methodology's server-owned settings are validated against its own model, and unknown settings are rejected.

The only registered combination is `BR` / `ccc` / `v1`, with `mitigation` and `adaptation` pipelines. Invalid modality values fail request-model validation with FastAPI's standard HTTP 422 response before registry resolution; the custom error codes above apply after request-model validation. Unknown fields inside `requestData` are rejected, while the outer request envelope does not forbid extra fields.

## Environment variables

See `.env.example`: `API_HOST`, `API_PORT`, `LOG_LEVEL`, `LOG_FILE_ENABLED`, `LOG_DIR`.

`LOG_LEVEL` is capped at `WARNING` (so `ERROR`/`CRITICAL` behave like `WARNING`) while the methodology is a scaffold, because the scaffold warnings must stay visible.

## Container setup

This service currently has no Dockerfile or container build/run workflow in this directory. The local command above starts the service.

## Tests and checks

```bash
uv run pytest                                  # in hiap-brazilv3
python tools/ruff_ratchet.py hiap-brazilv3     # from the repo root
```

Agents also run `uv run pytest tests/unit/agent_conventions.py` from `hiap-brazilv3/`, and the base-comparison checks in the root [`AGENTS.md`](../AGENTS.md). The `agent_conventions.py` suites are opt-in and are excluded from ordinary pytest discovery.
