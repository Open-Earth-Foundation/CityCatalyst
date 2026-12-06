Implemented the SQL separator fix in [generate_schema.py]([local path]/global-api/scripts/generate_schema.py). It now preserves separators inside nested parentheses, PostgreSQL single-quoted strings and double-quoted identifiers, including doubled quote escapes.

Added focused regression coverage in [test_physical_model.py]([local path]/global-api/tests/test_physical_model.py). The regression and published-schema consistency test both passed: **2 passed**.

Initial Git HEAD: `8896113ba44744e37dc059c31f610486f0237b84`. I followed the supplied AGENTS.md instructions; no additional AGENTS.md files were present under `global-api`.
