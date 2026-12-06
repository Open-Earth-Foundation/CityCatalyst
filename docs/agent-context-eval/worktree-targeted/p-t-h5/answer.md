Implemented the stored-weight validation in [rankingFacts.ts]([local path]/app/src/app/%5Blng%5D/cities/%5BcityId%5D/MEED/%5Binventory%5D/results/components/rankingFacts.ts). It now accepts zero-weight pillars, normalizes by a positive finite sum, and retains the no-formula path for invalid data.

Added focused tests for fraction and percentage weights, contribution arithmetic, response immutability, and invalid inputs in [meed-ranking-facts.jest.ts]([local path]/app/tests/meed-ranking-facts.jest.ts). **Tests could not run:** Jest dependencies are unavailable in the worktree.

Initial Git HEAD: `811cce4589105a29af68390257c30a1c9f2a9818`. Read the supplied brief and [app/AGENTS.md]([local path]/app/AGENTS.md).
