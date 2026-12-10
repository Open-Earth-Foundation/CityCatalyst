# Climate Advisor Database Migrations

This directory contains database migrations for the Climate Advisor service using Alembic.

## Overview

The Climate Advisor service uses:
- **SQLAlchemy** for ORM and database models
- **Alembic** for database migration management
- **PostgreSQL with pgvector** for this migration chain. The initial revision uses
  `CREATE EXTENSION vector`, PostgreSQL JSONB/UUID types, and a VECTOR column;
  this chain does not support SQLite, even though some service tests use SQLite.

This chain targets `CA_DATABASE_URL` and records revisions in `alembic_version`.
The separate CNB workspace/reference database uses `CNB_DATABASE_URL`,
`cnb-alembic.ini`, and `cnb_alembic_version`; see
[CNB migrations](../cnb_migrations/README.md). Never point this default chain at
the CNB database. CA also owns the Concept Note run, context-bundle, and upload
records; those are distinct from the CNB workspace/reference tables.

## Migration Files Structure

```
migrations/
├── env.py                 # Alembic environment configuration
├── script.py.mako        # Template for new migration files
├── versions/             # Individual migration files
│   ├── 20250118_120000_initial_schema.py
│   └── ...              # Subsequent revisions and merge revisions
└── README.md            # This file
```

## Quick Start

### Prerequisites

1. Ensure your database URL is configured in environment variables:
   ```bash
   export CA_DATABASE_URL="postgresql://user:password@localhost:5432/climate_advisor"
   ```

2. Make sure the PostgreSQL database exists, pgvector is installed on the server,
   and the migration role can create the extension and schema objects.
3. Install dependencies from `climate-advisor/` with `uv sync --locked --group dev`.
   `migrations/env.py` loads the first existing `.env` from the Climate Advisor
   root, current directory, or its parent, without overriding exported variables.

### Running Migrations

Use the helper script from the `climate-advisor/` root:

```bash
# Apply all pending migrations
uv run --directory service python -m migrate upgrade

# Check current migration status
uv run --directory service python -m migrate current

# View migration history
uv run --directory service python -m migrate history
```

### Creating New Migrations

#### Auto-generate from model changes (recommended):
```bash
uv run --directory service python -m migrate auto "add new column to users table"
```

#### Create empty migration for custom changes:
```bash
uv run --directory service python -m migrate create "add custom index"
```

### Rolling Back Migrations

```bash
# Downgrade one migration
uv run --directory service python -m migrate downgrade

# Downgrade to specific revision
uv run --directory service python -m alembic downgrade <revision_id>
```

## Migration Best Practices

### 1. **Always Review Auto-Generated Migrations**
Auto-generated migrations might not capture all changes correctly. Always review and test them.

### 2. **Use Descriptive Names**
```bash
# Good
uv run --directory service python -m migrate auto "add user preferences table"

# Bad  
uv run --directory service python -m migrate auto "changes"
```

### 3. **Test Migrations Both Ways**
- Test upgrade: `uv run --directory service python -m migrate upgrade`
- Test downgrade: `uv run --directory service python -m migrate downgrade`

### 4. **Handle Data Migrations Carefully**
For complex data transformations, create custom migrations:

```python
def upgrade() -> None:
    # Schema changes first
    op.add_column('threads', sa.Column('new_field', sa.String(50)))
    
    # Data migration
    connection = op.get_bind()
    connection.execute(
        text("UPDATE threads SET new_field = 'default_value' WHERE new_field IS NULL")
    )
```

### 5. **Index Management**
Always create indexes for foreign keys and frequently queried columns:

```python
def upgrade() -> None:
    op.create_table('messages', ...)
    op.create_index('ix_messages_thread_id', 'messages', ['thread_id'])
    op.create_index('ix_messages_user_id', 'messages', ['user_id'])
```

## Development Workflow

### Adding New Models

1. Create/modify your CA SQLAlchemy models in `service/app/models/db/` (paths
   here are relative to `climate-advisor/`)
2. Import the model in `service/migrations/env.py` (if not already imported)
   and ensure it uses `app.db.base.Base`, not the separate CNB metadata
3. Generate migration: `uv run --directory service python -m migrate auto "add new model"`
4. Review the generated migration file
5. Test the migration: `uv run --directory service python -m migrate upgrade`
6. Test rollback: `uv run --directory service python -m migrate downgrade`

### Modifying Existing Models

1. Update your SQLAlchemy model
2. Generate migration: `uv run --directory service python -m migrate auto "modify model description"`
3. Review and test as above

## Environment Variables

| Variable | Description | Example |
|----------|-------------|---------|
| `CA_DATABASE_URL` | Database connection URL | `postgresql://user:pass@localhost:5432/climate_advisor` |
| `CA_DATABASE_ECHO` | Enable application SQL query logging; Alembic logging is configured separately in `service/alembic.ini` | `true` (optional) |

## Troubleshooting

### Common Issues

#### **Migration fails with "relation already exists"**
```bash
# Check current migration state
uv run --directory service python -m migrate current

# Only after verifying the existing schema matches the target revision:
# record the revision without running migrations
uv run --directory service python -m alembic stamp head
```

#### **Auto-generation not detecting changes**
1. Ensure model imports are in `migrations/env.py`
2. Check that your models inherit from the correct `Base`
3. Verify database connection is working

#### **Migration rollback fails**
- Check if the downgrade function is properly implemented
- Some changes (like dropping data) might not be reversible
- Consider creating a data backup before complex migrations

### Manual Alembic Commands

If you need more control, use Alembic directly:

```bash
# From the climate-advisor root
uv run --directory service python -m alembic current
uv run --directory service python -m alembic upgrade head
uv run --directory service python -m alembic downgrade -1
uv run --directory service python -m alembic revision -m "description"
uv run --directory service python -m alembic revision --autogenerate -m "description"
uv run --directory service python -m alembic history
```

## Integration with Docker

The repository's `docker-compose.yml` overrides the image command to apply both
chains before starting Uvicorn: `alembic.ini` first, then `cnb-alembic.ini`.
The Dockerfile itself starts Uvicorn without applying migrations. Kubernetes
uses separate CA and CNB migration Jobs in `k8s/migrate-*.yml` and
`k8s/cnb-migrate-*.yml`; preserve that separation when deploying.

## Testing

Use a disposable PostgreSQL database with pgvector to test upgrade and downgrade.
Set `CA_DATABASE_URL` to that database and run the commands above. SQLite service
tests do not validate this PostgreSQL migration chain. Review data-changing
revisions and take a backup before applying or reversing them against real data.
