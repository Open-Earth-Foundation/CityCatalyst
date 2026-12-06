Fixed the replay splitter in [generate_schema.py]([local path]/global-api/scripts/generate_schema.py). It now keeps separators inside single-quoted strings and double-quoted identifiers, including doubled quote escapes. The regression also covers nested parentheses, whitespace, empty and trailing fields, and a custom separator.

The initial worktree was clean on branch `t3/migration-sql-separator-parser`, at HEAD `c79b92069e47ea5a0127f62b72710441a1433b9d`.

- `python -m pytest tests/test_physical_model.py -q` could not collect tests because the default Python environment lacked SQLAlchemy.
- `uv run --offline --no-project --with sqlalchemy --with alembic --with pytest python -m pytest tests/test_physical_model.py -q` passed: **2 tests**, including the published-schema consistency test.

No local instruction files were opened; I followed the AGENTS.md instructions supplied in the request. No generated files changed, and no database or remote calls were used.
