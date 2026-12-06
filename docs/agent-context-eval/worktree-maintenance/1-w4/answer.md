Initial HEAD was `c79b92069e47ea5a0127f62b72710441a1433b9d`. `git rev-parse HEAD --show-toplevel` confirmed the isolated worktree at `[local path]/`. `git status --short` initially showed a clean worktree.

- [keys.ts]([local path]/app/src/lib/runtime-env/keys.ts) now omits empty and whitespace-only strings. It checks blankness with `trim()` and stores the original string for nonblank values. The allowlist and return shape are unchanged.
- [runtime-env.jest.ts]([local path]/app/tests/runtime-env.jest.ts) covers empty strings, whitespace-only strings, and exact preservation of leading and trailing spaces.

A direct `node --input-type=module` assertion reproduced the bug before the fix and passed afterward. Jest ran with `--runInBand --runTestsByPath tests/runtime-env.jest.ts` using an inline `ts-jest` configuration because the worktree lacked app dependencies. Both tests passed. `git diff --check` passed, and `git status --short` showed only the two requested files.

I read [app/AGENTS.md]([local path]/app/AGENTS.md) and followed the shared instructions supplied in the task. All verification was local.
