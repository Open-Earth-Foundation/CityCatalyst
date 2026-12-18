# Climate Advisor Database Migrations

Climate Advisor has two Alembic chains, run from `climate-advisor/service`. This
directory holds the default Climate Advisor (CA) chain; `cnb_migrations/` holds
the Concept Note Builder (CNB) workspace and reference chain. `migrate.py` wraps
the common CA commands (`upgrade`, `downgrade`, `current`, `history`).

## CA chain

This chain targets `CA_DATABASE_URL` and records revisions in `alembic_version`.
It needs PostgreSQL with pgvector: the initial revision runs
`CREATE EXTENSION vector` and uses JSONB, UUID and VECTOR columns, so it does not
support SQLite even though some service tests use SQLite. The database must
exist, pgvector must be installed on the server, and the migration role must be
allowed to create the extension and schema objects. `migrations/env.py` loads the
first existing `.env` from the Climate Advisor root, current directory, or its
parent, without overriding exported variables.

CA also owns the Concept Note run, context-bundle and upload records; those are
distinct from the CNB workspace/reference tables. Never point this chain at the
CNB database.

```bash
# From climate-advisor/
uv run --directory service python -m migrate upgrade
uv run --directory service python -m migrate current
uv run --directory service python -m migrate downgrade  # one revision
```

Neither chain has a `script.py.mako` revision template, so `migrate create`,
`migrate auto` and `alembic revision` fail until one is added; new revisions are
written by hand, following the existing files in `versions/`.

## CNB chain

The CNB chain uses `-c cnb-alembic.ini` and records revisions in
`cnb_alembic_version`. It reads `CNB_DATABASE_URL` from the process environment
and, unlike the CA chain, does not load `.env`. It must never receive
`CA_DATABASE_URL`. The initial revision creates schema only and inserts no
reference or example data.

```bash
# From climate-advisor/service, with CNB_DATABASE_URL exported
uv run alembic -c cnb-alembic.ini upgrade head
```

Use only rotated credentials from the environment's secret manager. URL-encode
passwords that contain reserved URL characters, and never paste or print the
resulting DSN in migration logs.

## Testing and recovery

Use a disposable PostgreSQL database with pgvector to test upgrade and downgrade.
Set `CA_DATABASE_URL` to that database and run the commands above. SQLite service
tests do not validate this PostgreSQL migration chain. Review data-changing
revisions and take a backup before applying or reversing them against real data.

`alembic stamp` only records a revision without running it. Use it (for example
after "relation already exists") only once you have independently verified that
the existing schema matches the target revision.
