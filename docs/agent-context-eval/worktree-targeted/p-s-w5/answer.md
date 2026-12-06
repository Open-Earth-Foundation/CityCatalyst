Implemented HIAP-MEED Top N validation in the prepared worktree. The resolver now raises `ValueError` for direct boolean, float, or string overrides. Positive integers still take precedence over `HIAP_MEED_TOP_N`, and the existing greater-than-zero validation and default fallback are preserved. [scoring_config.py]([local path]/hiap-meed/app/modules/prioritizer/scoring_config.py:138)

Added eight regression cases to the existing scoring tests. All 33 tests in the file passed with `--noconftest`, which skipped the shared FastAPI fixtures. `git diff --check` passed. Only the scoring configuration and its test file changed. [test_scoring_weights.py]([local path]/hiap-meed/tests/unit/test_scoring_weights.py:11)

Initial Git HEAD was `811cce4589105a29af68390257c30a1c9f2a9818`. Explicitly read `hiap-meed/AGENTS.md` and the repo’s `simplify-after-change` and `docs-after-change` skill files. Updated the resolver docstring and checked the README’s Top N examples and default description.
