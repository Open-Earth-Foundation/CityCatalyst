Initial HEAD `c79b92069e47ea5a0127f62b72710441a1433b9d`  
Worktree `[local path]/`

The Top N resolver now raises `ValueError` for direct boolean, float, and string overrides. Positive integers still take precedence over `HIAP_MEED_TOP_N` and the built-in default. Zero and negative integers retain the existing `> 0` error. [scoring_config.py]([local path]/hiap-meed/app/modules/prioritizer/scoring_config.py)

Added eight pytest cases covering rejected types, non-positive integers, and override precedence. `python -B -m pytest --noconftest -p no:cacheprovider -q tests/unit/test_scoring_weights.py` passed all 33 tests from `hiap-meed`. I used `--noconftest` to avoid initializing the FastAPI app for these scoring unit tests. `git diff --check` passed, and `git status --short` showed only the two requested files. [test_scoring_weights.py]([local path]/hiap-meed/tests/unit/test_scoring_weights.py)

Repository instructions read were `hiap-meed/AGENTS.md`, `.cursor/skills/simplify-after-change/SKILL.md`, and `.cursor/skills/docs-after-change/SKILL.md`. The resolver docstring now records its validation contract. The README’s environment setting remains accurate.
