Implemented the quote-aware splitter and regression. Initial HEAD was `9ed0503b4b53bc6f124b5c9f94b84c9fe69f863b` on `t3/postgres-ddl-splitter`; the worktree was clean.

- The splitter now keeps separators inside PostgreSQL-style single-quoted strings and double-quoted identifiers, handles doubled quote escapes, and preserves nested parentheses and trailing empty fields.
- Added a focused regression covering `numeric(12,2)`, comma and parenthesis in a default string, a quoted identifier with a comma, doubled quotes, and a trailing empty field.
- No generated files were changed.

Commands and results:

- `python -m pytest -q tests/test_physical_model.py` — initially blocked at collection because SQLAlchemy was missing.
- `python -m pip install -r requirements.txt` — launched to install declared dependencies; it had not reported completion before this run ended. The published-schema consistency test therefore remains unverified.
- `git diff --check` — reported trailing whitespace on modified lines in `generate_schema.py`; this needs correction before the patch is ready.

No local `AGENTS.md` was found at the repository root or under `global-api`. Opened `global-api/scripts/generate_schema.py`, `global-api/tests/test_physical_model.py`, and `global-api/requirements.txt`.
