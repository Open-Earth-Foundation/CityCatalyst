Implemented strict manifest year parsing in [BulkInventoryImportMatcher.ts]([local path]/app/src/backend/BulkInventoryImportMatcher.ts). After trimming, only four ASCII digits in the range 1000–9999 provide an override. Filename parsing and other manifest fields were left unchanged.

Added tests for manifest precedence and fallback to the filename, job year, or missing-year error in [bulk-inventory-import-matcher.jest.ts]([local path]/app/tests/backend/bulk-inventory-import-matcher.jest.ts). **The tests could not run:** Jest is unavailable in the worktree, and no dependencies were installed.

Initial Git HEAD: `811cce4589105a29af68390257c30a1c9f2a9818`. I read the supplied brief and [app/AGENTS.md]([local path]/app/AGENTS.md).
