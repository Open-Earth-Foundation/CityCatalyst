Implemented zero-weight support in [rankingFacts.ts]([local path]/app/src/app/%5Blng%5D/cities/%5BcityId%5D/MEED/%5Binventory%5D/results/components/rankingFacts.ts) and added focused normalization, invalid-data, contribution-consistency, and immutability cases in [meed-ranking-facts.jest.ts]([local path]/app/tests/meed-ranking-facts.jest.ts).

Initial Git HEAD: `811cce4589105a29af68390257c30a1c9f2a9818`.

`git diff --check` passed. I did not run the Jest tests. I read `hiap-meed/AGENTS.md` and `app/AGENTS.md`; their mandatory `simplify-after-change` and `docs-after-change` skills were not applied. No package install or network command was run.
