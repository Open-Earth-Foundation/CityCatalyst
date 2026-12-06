Updated the MEED results weight reader to accept finite, non-negative pillar weights when their sum is positive and finite. It normalizes fraction and percentage forms using the stored weights; missing, malformed, negative, all-zero, and overflowing values remain on the no-formula path.

Added focused tests for zero-weight cases, response immutability, invalid inputs, and consistency with the contribution calculation. **The tests could not run**: Jest could not load its configuration because `ts-jest` is missing from this worktree’s dependencies.

Initial state: branch `t3/meed-zero-weight-formula`, HEAD `c79b92069e47ea5a0127f62b72710441a1433b9d`, clean worktree. I opened the supplied shared instructions and [app/AGENTS.md]([local path]/app/AGENTS.md).

Changed [rankingFacts.ts]([local path]/app/src/app/%5Blng%5D/cities/%5BcityId%5D/MEED/%5Binventory%5D/results/components/rankingFacts.ts) and [meed-ranking-facts.jest.ts]([local path]/app/tests/meed-ranking-facts.jest.ts). No push or deployment was performed.
