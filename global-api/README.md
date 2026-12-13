## CityCatalyst Global API

The Global API serves city-scale emissions, climate risk, actions, projects and finance data for CityCatalyst. The established API includes `/api/v0` and `/api/v1` routes; no public v2 endpoints are registered yet.

### Requirements

It runs on Python 3 (the Docker image uses Python 3.11) and requires PostgreSQL. The container also installs GDAL system packages for geospatial dependencies.

### Setup

#### Code

Run these commands from `global-api/`. Install the requirements with `pip`, preferably in a virtual environment:

```bash
pip install -r requirements.txt
```

#### Database

You have to create a Postgres database user:

```bash
createuser ccglobal
```

Then create a database:

```bash
createdb ccglobal -O ccglobal
```

Then apply the schema migrations with Alembic. Migrations do not read the application's `.env` or `DB_*` settings. Set `ALEMBIC_URL` to your database connection URL; otherwise `alembic.ini` points to host `cc-global-api-db`. For the local database above:

```bash
ALEMBIC_URL='postgresql://ccglobal:@localhost:5432/ccglobal' alembic upgrade head
```

You should re-run alembic each time a new database migration is added.

#### Configuration

Copy `sample.env` to `.env` and edit it to match your configuration.

```bash
cp sample.env .env
```

All settings below are required by `settings.py`. These are sample values from `sample.env`, not code defaults; environment variables can override `.env` values.

- `PROJECT_NAME`: API title; sample `CityCatalyst-Global-API`
- `DB_NAME`: database name; sample `ccglobal`
- `DB_USER`: database user; sample `ccglobal`
- `DB_PASSWORD`: database password; blank in the sample (local authentication must allow it)
- `DB_HOST`: database host; sample `localhost`
- `DB_PORT`: integer database port; sample `5432`

### Running

```bash
python main.py
```

If your system names the interpreter `python3`, use:

```bash
python3 main.py
```

The development server listens on `0.0.0.0:8000` with reload enabled. Open `http://localhost:8000/docs` for Swagger UI or `/openapi.json` for the schema.

### Code layout

- `main.py`: FastAPI app, route registration and development server entry point
- `routes/legacy/`: current v0/v1 route implementations
- `db/`: SQLAlchemy connection/session setup and provenance helpers (there is no `models/` directory)
- `migrations/`: Alembic schema migrations
- `data-model/`: generated physical schema documentation
- `tests/legacy/`: pytest tests
- `utils/` and `scripts/`: utility and maintenance scripts
- `../.github/workflows/global-api-*.yml`: repository-level CI and deployment workflows

### Tests and checks

From `global-api/` (most tests need the database above):

```bash
pytest tests/
```

Lint ratchet, from the repository root (needs `uv`):

```bash
python tools/ruff_ratchet.py global-api
```

Agents also run `python -m pytest tests/agent_conventions.py` from `global-api/`, and the base-comparison checks in the root [`AGENTS.md`](../AGENTS.md). The `agent_conventions.py` suites are opt-in and are excluded from ordinary pytest discovery.

### Schema documentation

After adding or changing a migration, run `python scripts/generate_schema.py` from `global-api/` and commit the regenerated files in `data-model/physical-model/` (`LAST_SYNCED.md` records the revision). The generator replays the migration files with mocked operations and needs no database. It ignores column drops and alterations, and `[skip]` or `[warn]` lines mean a migration was not replayed or not fully replayed, so check the output: the diagrams are a reconstruction, not proof of the deployed schema.

### Deployment

- `global-api-develop.yml`: push to `develop` deploys to the dev EKS cluster.
- `global-api-test.yml`: push to `main` deploys to test.
- `global-api-tag.yml`: a `vX.Y.Z` tag deploys to production.

### CCRA Adapta endpoint

`GET /api/v1/cities/{actor_id}/climate-risk/adapta`

Optional query params:

- `timeframe` (int; when omitted, all years for the city and scenario are returned—summary collapses one row per `(timeframe, sector, risk, component)`; chain returns every leaf row. When set, the response is restricted to that year.)
- `scenario` (text; defaults to `current`)
- `level` (`summary` or `chain`; defaults to `summary`)

Response shape:

- `meta`: city/scenario/release provenance; `timeframe` is null when no year filter; `timeframe_resolution` is `all_years` or `single_year`
- `data`: risk rows each include `timeframe`, plus `null_type` and derived `value_status`

The endpoint reads `modelled.city_adapta_risk_fact` for source dataset `br-mcti/adaptabrasil`. `value_status` is `data_unavailable` for `null_type=data_gap_null`, otherwise `ok`. Invalid `level` values return HTTP 400; no matching data returns HTTP 404. See `routes/legacy/city_adapta_risk.py` and `tests/legacy/test_city_adapta_risk.py`.
