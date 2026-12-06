**Initial HEAD** `9ed0503b4b53bc6f124b5c9f94b84c9fe69f863b`  
**Isolated worktree** `[local path]/`

- [scoring_config.py]([local path]/hiap-meed/app/modules/prioritizer/scoring_config.py:138) now raises `ValueError` for direct boolean, float, and string overrides. Positive integers still take precedence over `HIAP_MEED_TOP_N`, and `None` still uses the existing environment or default. Zero and negative integers retain the existing validation error.
- [test_scoring_weights.py]([local path]/hiap-meed/tests/unit/test_scoring_weights.py:29) adds eight focused cases covering rejected overrides, positive integers, and fallback precedence.

From `hiap-meed`, `python -B -m pytest -p no:cacheprovider tests/unit/test_scoring_weights.py` stopped during conftest loading because the local interpreter lacks `fastapi`. The focused rerun with `--noconftest` passed all 33 tests. `git diff --check` passed, and `git status --short` showed only the two requested files.

I followed the `AGENTS.md` instructions supplied in the request. No repository instruction file was opened from disk.
