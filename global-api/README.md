# CityCatalyst Global API

The Global API is a FastAPI service that serves city-scale emissions, climate risk, actions, projects and finance data for CityCatalyst from its own PostgreSQL database.

## Requirements

Python 3.11 (the version the Docker image uses), PostgreSQL, and the GDAL system packages for the geospatial dependencies.

## Setup

Run every command in this file from `global-api/`: `settings.py` reads `.env` and Alembic reads `alembic.ini` from the current directory, so the app, the tests and the migrations must start there. Install the requirements, preferably in a virtual environment:

```bash
pip install -r requirements.txt
```

### Database

```bash
createuser ccglobal
createdb ccglobal -O ccglobal
```

Migrations ignore `.env` and the `DB_*` settings. Without `ALEMBIC_URL`, `alembic.ini` targets the host `cc-global-api-db`. For the local database above:

```bash
ALEMBIC_URL='postgresql://ccglobal:@localhost:5432/ccglobal' alembic upgrade head
```

Re-run the upgrade whenever new migrations arrive.

### Configuration

```bash
cp sample.env .env
```

`settings.py` has no defaults, so every variable in `sample.env` must be set. A blank `DB_PASSWORD` needs local authentication that allows it. The app and the test suite both import the settings, so `.env` is needed before either runs.

## Running

```bash
python main.py
```

The server listens on port 8000 with reload enabled. Swagger UI is at `http://localhost:8000/docs`.

## Code layout

Despite its name, `routes/legacy/` holds all current v0 and v1 routes. `data-model/physical-model/` is generated; do not edit it by hand.

## Tests

After `cp sample.env .env`:

```bash
pytest tests/
```

The tests mock the database session. They need the settings, not a live database.

## Schema documentation

`scripts/generate_schema.py` ignores column drops and alterations. A `[skip]` or `[warn]` line in its output means a migration was not replayed or not fully replayed, so read the output. The diagrams are a reconstruction, not proof of the deployed schema.
