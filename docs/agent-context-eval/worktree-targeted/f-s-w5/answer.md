`resolve_top_n` now raises `ValueError` for direct boolean, float, and string overrides. It still accepts positive integers, rejects zero and negative integers, and uses `HIAP_MEED_TOP_N` or the built-in default when no override is supplied. Changes are limited to `scoring_config.py` and `test_scoring_weights.py`.

All 33 scoring tests passed with `--noconftest`, including eight new cases. The standard pytest invocation stopped during shared fixture loading because `langdetect` is missing. `git diff --check` passed.

Initial Git HEAD was `8896113ba44744e37dc059c31f610486f0237b84`. I read `hiap-meed/AGENTS.md` and the repository’s `simplify-after-change` and `docs-after-change` skill files. I updated the resolver docstring and checked the README and scoring overview for documentation impact.
