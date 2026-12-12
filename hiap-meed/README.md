# HIAP-MEED

`hiap-meed` is a FastAPI service that scores and ranks city climate actions (the MEED prioritization pipeline) and generates output-plan reports. The CityCatalyst app calls it through `HIAP_MEED_API_URL` (see `app/env.example`). It fetches city and action data from the Global API and the legal dataset in S3.

## Prerequisites and install

You need Python 3.12 and [uv](https://docs.astral.sh/uv/). Docker is optional. From `hiap-meed/`:

```bash
uv sync
```

## Configuration

```bash
cp .env.example .env
```

`.env.example` lists every variable. A first run needs:

- `OPENAI_API_KEY` for reports and translations.
- `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` to read the legal CSV (`HIAP_MEED_LEGAL_DATA_SOURCE=s3`; the bucket region comes from `HIAP_MEED_LEGAL_S3_REGION`), unless you set that source to `mock`.
- `MLFLOW_TRACKING_USERNAME` and `MLFLOW_TRACKING_PASSWORD` for the hosted MLflow, or set `MLFLOW_ENABLED=false`.

Leave `OPENROUTER_API_KEY` empty. Only the release-time sidecar job uses it.

## Run locally

```bash
uv run python -m app.main
```

Check `http://localhost:8000/health` and `http://localhost:8000/docs`.

With Docker:

```bash
bash docker_startup.sh
```

This builds the image and runs it with `logs/` mounted. To run MLflow locally too, set `MLFLOW_TRACKING_URI=http://mlflow:5000` in `.env` and run:

```bash
docker compose up --build
```

## Tests and checks

From `hiap-meed/`:

```bash
uv run pytest -c pytest.ini -m "not external"
```

CI runs this command. Tests marked `external` call live services. Run them with `uv run pytest -c pytest.ini -m external` only when you have credentials.

From the repository root:

```bash
python tools/ruff_ratchet.py hiap-meed
```

This needs `uvx`.

Agents also run `uv run pytest tests/unit/agent_conventions.py` from this service directory, and the base-comparison checks in the root `AGENTS.md`. The `agent_conventions.py` suites are opt-in and are excluded from ordinary pytest discovery.

## Deployment

- `.github/workflows/hiap-meed-develop.yml` deploys to dev on a push to `develop`. On pull requests to `develop` it runs the checks and does not deploy.
- `.github/workflows/hiap-meed-test.yml` deploys to test on a push to `main`.
- `.github/workflows/hiap-meed-tag.yml` deploys to prod on a `vX.Y.Z` tag.

Workflows set MLflow and other credentials from GitHub Secrets.

## Operational notes

- Use the shared non-admin MLflow service account. Do not use the MLflow admin account.
- Legal `authority_scope` in reports comes only from a reviewed sidecar in S3 next to the legal CSV. Someone publishes it at release time with `uv run python -m app.scripts.generate_authority_scope_sidecar`; see that script's docstring for the generate, review and publish steps. Generation calls a paid model through OpenRouter. Report-serving pods only read the sidecar. When it is missing or stale, reports fall back to conservative wording.
- The service is stateless. Callers send the stored prioritization snapshot. CityCatalyst, not hiap-meed, stores snapshots and reports.
