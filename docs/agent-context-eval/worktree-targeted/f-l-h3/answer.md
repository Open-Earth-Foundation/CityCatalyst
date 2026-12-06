Initial Git HEAD: `8896113ba44744e37dc059c31f610486f0237b84`.

Updated [generate_schema.py](/abs/path[local path]/global-api/scripts/generate_schema.py) so top-level splitting tracks single-quoted strings, double-quoted identifiers, doubled quote escapes, and nested parentheses. Added a focused splitter regression.

The published-schema consistency test, `python -m pytest -q tests/test_physical_model.py`, **failed**: it reports `schema.dbml` differs from the regenerated output. I did not update generated files, as the brief prohibited generated-file churn. The test failure concerns the checked-in schema comparison; the new regression is included in that test module but did not run independently.

Instruction files: checked the worktree root and `global-api/AGENTS.md`; neither exists. The only other instructions explicitly read were the supplied `H3.txt` brief. Only `global-api/scripts/generate_schema.py` is modified.
