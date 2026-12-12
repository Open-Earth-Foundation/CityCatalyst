# Climate Advisor Service

Climate Advisor (CA) is the FastAPI service behind the CityCatalyst (CC) chat
assistant and the Concept Note Builder (CNB). The CityCatalyst app calls its
`/v1/*` API; CA reads inventory data back from CityCatalyst and calls LLMs
through OpenRouter.

## Prerequisites and install

- Python 3.11 or 3.12
- `uv`
- Docker, for the local PostgreSQL (pgvector) container

```bash
cd climate-advisor
uv sync --locked --group dev
```

## Configuration

Copy `climate-advisor/.env.example` to `climate-advisor/.env`; the example file
lists every variable. A first run needs:

- `OPENROUTER_API_KEY`
- `CA_DATABASE_URL` and `CNB_DATABASE_URL` (the example values match the compose
  database on `localhost:5433`)
- `CC_BASE_URL` and `CC_API_KEY`, to talk to a local CityCatalyst

`MLFLOW_ENABLED=true` in the example sends traces to the dev MLflow server. Set
it to `false` if you have no MLflow service account; otherwise check your
credentials with `uv run --directory service python -m scripts.mlflow_preflight`.

## Run locally

```bash
cd climate-advisor
docker compose up -d postgres
uv run python scripts/setup_database.py
uv run --directory service alembic -c cnb-alembic.ini upgrade head
uv run --directory service uvicorn app.main:app --host 0.0.0.0 --port 8081 --reload
```

A new compose volume creates both the `climateadvisor` and `cnb` databases. If
an older volume has no `cnb` database, create it once with
`docker compose exec postgres createdb -U climateadvisor cnb`.

Check http://localhost:8081/docs, http://localhost:8081/health and
http://localhost:8081/ready.

To run the service in Docker as well, built from your working tree:

```bash
cd climate-advisor
docker compose up -d --build
```

Compose publishes CA on port 8081 and runs both migration chains on startup.

## Tests and checks

```bash
cd climate-advisor
uv run --directory service pytest tests/
cd ..
python tools/ruff_ratchet.py climate-advisor
```

The CNB migration tests skip unless `CNB_TEST_DATABASE_URL` points at a
PostgreSQL database.

Agents also run `uv run pytest --import-mode=importlib service/tests/agent_conventions.py benchmark/cnb/tests/agent_conventions.py` from this service directory, and the base-comparison checks in the root `AGENTS.md`. The `agent_conventions.py` suites are opt-in and are excluded from ordinary pytest discovery.

## Deployment

- `.github/workflows/climate-advisor-develop.yml`: tests on pull requests to
  `develop`; deploys to EKS dev on push to `develop`.
- `.github/workflows/climate-advisor-test.yml`: deploys to EKS test on push to
  `main`.
- `.github/workflows/climate-advisor-tag.yml`: deploys to EKS prod on a
  `vX.Y.Z` tag.

Each deploy starts the CA and CNB migration jobs. It waits only for the CNB job
and stops before rollout if that job fails; a CA migration failure does not
block rollout.

## Operational notes

- The CA and CNB databases have separate Alembic chains and version tables.
  Never run the default CA chain (`alembic.ini`) against the CNB database.
- Production: take an RDS snapshot or schema backup before deploying a
  migration. Roll back the application image on its own; do not downgrade a
  schema after application data has been written.
- The knowledge-base PDFs are not in git. To fill the vector store, put them in
  `vector_db/files/` and, from `climate-advisor/`, run
  `uv run python vector_db/upload_to_db.py --directory vector_db/files`. This
  calls OpenAI embeddings and needs `OPENAI_API_KEY`.
- `service/tests/real/` runs real LLM calls and spends OpenRouter credit. It is
  skipped unless `RUN_REAL_LLM=1`, needs a running local CityCatalyst seeded
  with `npm run seed-cc1021-multicity` in `app/`, and stops at
  `REAL_LLM_COST_CAP_USD` (default 2). Example:
  `RUN_REAL_LLM=1 uv run --directory service pytest tests/real -k "R2 or R8" -s`
- On Windows, if `uv sync` fails with `invalid peer certificate: UnknownIssuer`
  and Anaconda sets `SSL_CERT_FILE`, clear that variable and retry with
  `uv sync --locked --group dev --native-tls`.
