I didn’t complete the implementation. Initial Git HEAD was `c79b92069e47ea5a0127f62b72710441a1433b9d`; the worktree showed branch `t3/meed-zero-weight-formula-1` and no short-status changes.

The relevant reader is `readRankingWeights` in [rankingFacts.ts]([local path]/app/src/app/%5Blng%5D/cities/%5BcityId%5D/MEED/%5Binventory%5D/results/components/rankingFacts.ts). It currently rejects any zero weight, so valid rankings with one or two zero-weight pillars take the no-formula path. The results page uses its output as the drawer’s `scoreWeights`.

Commands run: `git status --short --branch`, `git rev-parse HEAD`, `rg` searches for ranking metadata/formula code and tests, and `Get-Content` reads of `rankingFacts.ts` and `app/package.json`. Results identified the reader and contribution helper; no focused `rankingFacts` test file was found. One attempted `Get-Content` failed because the path contained literal brackets; the subsequent `-LiteralPath` read succeeded.

Explicitly opened local instruction files: none. I did not edit files or run tests.
