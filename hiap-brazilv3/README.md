# HIAP Brazil v3 (scaffold)

FastAPI scaffold for the Brazil v3 climate-action prioritization service (CC-1023). It serves `POST /v1/prioritize`. No other service calls it yet. The design follows `hiap-meed/docs/modular-hiap-architecture-rfc.md`.

The service is a scaffold. Its rankings are fictitious mock data, so do not use them for decisions. Mitigation and adaptation share the same three pillars only as a scaffold assumption, not as a decision.

## Install

Requires Python 3.12 and `uv`.

```bash
cd hiap-brazilv3
uv sync
```

## Configuration

To change the defaults, copy `.env.example` to `.env`. Never commit `.env`. Every variable has a default, so the first run needs none of them.

## Run

```bash
uv run python -m app.main
```

The service listens on port 8000 (`API_PORT`).

## Tests and checks

```bash
uv run pytest                                  # in hiap-brazilv3
python tools/ruff_ratchet.py hiap-brazilv3     # from the repo root
```

## CI and deployment

`.github/workflows/hiap-brazilv3-develop.yml` runs both checks on pushes and pull requests to `develop`. The service has no deployment yet.
