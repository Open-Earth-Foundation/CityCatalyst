# High Impact Actions Prioritizer (HIAP)

HIAP is a FastAPI service that ranks climate actions for a city and generates implementation plans for them. The CityCatalyst web app calls it through `HIAP_API_URL`. It reads actions, city context and climate risk data from the CityCatalyst Global API.

## Prerequisites and install

You need Python 3.12+ and [uv](https://docs.astral.sh/uv/). From `hiap/`:

```bash
uv sync --dev
```

## Configuration

Copy `hiap/.env.example` to `hiap/.env`. That file lists every variable. Never commit `.env`.

The server refuses to start unless `OPENAI_API_KEY`, `LANGCHAIN_PROJECT_NAME_PRIORITIZER` and `LANGCHAIN_PROJECT_NAME_PLAN_TRANSLATION` are non-empty. Placeholders are enough to start it and open `/docs`, but endpoints that call the LLM need a real key. The `OPENAI_MODEL_NAME_*` variables come prefilled. The example sets `EXPLANATIONS_ENABLED=false`, so rankings come without explanations until you set it to `true`. Downloading vector stores from S3 needs `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `S3_BUCKET_NAME`.

## Run locally

`app/` is not a Python package, so run it from inside `hiap/app`:

```bash
cd app
uv run python main.py
```

Swagger UI is at `http://localhost:8000/docs`.

### With Docker

The container downloads vector stores from S3 when it starts, and exits if the download fails. If you have no S3 access, set `HIAP_SKIP_S3_DOWNLOADS=true`. From `hiap/`:

```bash
docker build -t hiap-app .
docker run -it --rm -p 8000:8000 --env-file .env --env HIAP_SKIP_S3_DOWNLOADS=true hiap-app
```

Leave out `--env HIAP_SKIP_S3_DOWNLOADS=true` when `.env` has valid AWS credentials and a bucket name.

## Tests and checks

From `hiap/`. The `external` marker covers tests that call live services, and CI skips them:

```bash
uv run pytest -c pytest.ini -m "not external"
uv run pytest -c pytest.ini
```

Lint ratchet, from the repository root:

```bash
python tools/ruff_ratchet.py hiap
```

Agents also run `uv run pytest tests/unit/agent_conventions.py` from this service directory, and the base-comparison checks in the root `AGENTS.md`. The `agent_conventions.py` suites are opt-in and are excluded from ordinary pytest discovery.

## Deployment

- `.github/workflows/hiap-develop.yml` deploys to dev on a push to `develop` that touches `hiap/`.
- `hiap-test.yml` deploys to test on a push to `main` that touches `hiap/`.
- `hiap-tag.yml` deploys to prod on a `vX.Y.Z` tag.

## Operational notes

- The plan creator, explanations and translations make paid OpenAI calls.
- Without the S3 vector stores, prioritization still works. Explanations are generated without national-strategy context. The plan creators give worse results and may fail.
