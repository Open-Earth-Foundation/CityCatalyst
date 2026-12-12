# CityCatalyst Global API

Global API is a read-only FastAPI service that serves curated third-party climate datasets from its own Postgres database (the `modelled` schema). CityCatalyst calls it for data whose sources have no public API.

## Install

You need Python 3.11, Postgres, and `uv` (for the lint check). From `global-api/`:

```bash
pip install -r requirements.txt
```

## Configure

```bash
cp sample.env .env
```

`settings.py` requires every variable in `sample.env`: `PROJECT_NAME`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`, `DB_HOST`, `DB_PORT`.

## Database

```bash
createuser ccglobal
createdb ccglobal -O ccglobal
ALEMBIC_URL=postgresql://ccglobal:@localhost/ccglobal alembic upgrade head
```

`alembic.ini` points at the cluster host, so set `ALEMBIC_URL` locally. Re-run the upgrade after pulling new migrations.

## Run

```bash
python main.py
```

The API listens on port 8000.

## Tests and checks

From the repository root:

```bash
python tools/ruff_ratchet.py global-api
```

From `global-api/` (most tests need the database above):

```bash
pytest tests/
python scripts/generate_schema.py
```

After adding a migration, run `generate_schema.py` and commit the changes in `data-model/physical-model/`; Agents must verify the generated files match the migration schema.

Agents also run `python -m pytest tests/agent_conventions.py` from this service directory, and the base-comparison checks in the root `AGENTS.md`. The `agent_conventions.py` suites are opt-in and are excluded from ordinary pytest discovery.

## Deployment

- `global-api-develop.yml`: push to `develop` deploys to the dev EKS cluster.
- `global-api-test.yml`: push to `main` deploys to test.
- `global-api-tag.yml`: a `vX.Y.Z` tag deploys to production.
