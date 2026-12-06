Initial Git HEAD was `9ed0503b4b53bc6f124b5c9f94b84c9fe69f863b`. The worktree was `[local path]/`.

- [keys.ts]([local path]/app/src/lib/runtime-env/keys.ts) now omits empty and whitespace-only entries. It uses `trim()` to check for blankness and stores the original string, preserving the allowlist and return shape.
- [runtime-env.jest.ts]([local path]/app/tests/runtime-env.jest.ts) covers empty values, mixed whitespace, and exact preservation of a value with surrounding whitespace.

I ran Jest with `--runInBand --no-cache` and an inline configuration using cached dependencies installed inside the isolated worktree. Both regression cases failed before the fix, and all three tests passed afterward. `git diff --check` passed, `git status --short` showed only the two requested files, and `git rev-parse HEAD` confirmed the initial commit.

I followed the `AGENTS.md` instructions supplied in the conversation and opened no additional repository instruction files.
