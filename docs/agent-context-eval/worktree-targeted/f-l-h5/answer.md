Initial Git HEAD: `8896113ba44744e37dc059c31f610486f0237b84`.

Updated `readRankingWeights` to accept zero weights, normalize them against the positive sum, and preserve the existing no-formula path for invalid or all-zero weights. Added focused tests for zero-weight normalization, contribution consistency, invalid inputs, and response immutability.

Explicitly read `app/AGENTS.md`. The focused Jest test could not run because Jest is unavailable in the worktree (`app/node_modules/.bin/jest.cmd` is missing). No package installs or network commands were run.
