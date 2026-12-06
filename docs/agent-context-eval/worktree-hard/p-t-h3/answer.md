Updated the replay splitter to preserve separators inside nested parentheses, PostgreSQL single-quoted strings and double-quoted identifiers, including doubled quote escapes. Added a focused regression covering those cases, custom separators, empty fields and trailing separators.

The initial worktree was clean at Git HEAD `9ed0503b4b53bc6f124b5c9f94b84c9fe69f863b`. No local instruction files were found or opened; I followed the AGENTS.md instructions provided in the request.

Verification attempted from `global-api`:

- `python -m pytest tests/test_physical_model.py -q` — **blocked during collection** because the available Python environment lacks `sqlalchemy`. Neither the regression nor the published-schema consistency test ran.

No generated files were changed, and no remote calls, push or deployment were made.
