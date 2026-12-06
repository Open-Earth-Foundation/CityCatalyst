Implemented quote-aware splitting for SQL replay, including doubled quote escapes and nested parentheses. Added a focused regression covering quoted separators, numeric types, custom separators, whitespace, and empty fields.

Both tests passed: `python -m pytest tests/test_physical_model.py -q` — including the published-schema consistency test.

Initial Git HEAD: `811cce4589105a29af68390257c30a1c9f2a9818`. The supplied repository instructions were read; no additional `AGENTS.md` was present at the repository root or under `global-api`.
