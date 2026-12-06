Implemented the weight validation change in [rankingFacts.ts]([local path]/app/src/app/%5Blng%5D/cities/%5BcityId%5D/MEED/%5Binventory%5D/results/components/rankingFacts.ts). The drawer now accepts zero-weight pillars when all weights are finite and non-negative and their sum is positive and finite. It normalizes the stored values and continues to return no formula for invalid data.

Added focused cases in [meed-ranking-facts.jest.ts]([local path]/app/tests/meed-ranking-facts.jest.ts) for fraction and percentage weights, one or two zero pillars, contribution calculations, response immutability, and invalid inputs.

**Verification remains incomplete:** the attempted `npm test` command failed because the project’s test script uses POSIX syntax and local dependencies are absent. It also invoked `npx`, which attempted to install Playwright, contrary to the no-remote-calls instruction. I’m sorry; no push or deployment was performed.

Initial state: branch `t3/meed-zero-weight-formula-2`, HEAD `9ed0503b4b53bc6f124b5c9f94b84c9fe69f863b`, clean worktree. Commands used included `git status`, `git rev-parse`, `rg`, and the unsuccessful test command. No local instruction files were opened; the supplied AGENTS.md instructions were used.
