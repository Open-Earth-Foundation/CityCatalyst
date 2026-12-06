`getPublicRuntimeEnv()` now omits empty and whitespace-only values. It preserves nonblank strings exactly, including surrounding whitespace, and retains the existing allowlist and return shape.

Changed only the helper and its Jest test. The regression covers empty strings, whitespace-only strings, and preservation of a padded URL.

Direct Node assertions and `git diff --check` passed. Jest was unavailable in the prepared worktree, so the Jest suite could not run.

Initial Git HEAD was `8896113ba44744e37dc059c31f610486f0237b84`. I explicitly read `app/AGENTS.md`.
