Implemented strict manifest-year validation in [BulkInventoryImportMatcher.ts]([local path]/app/src/backend/BulkInventoryImportMatcher.ts). After trimming, only four ASCII digits from `1000` through `9999` produce an override. Filename parsing and other manifest columns are unchanged.

Added [matcher tests]([local path]/app/tests/backend/bulk-inventory-import-matcher.jest.ts) for manifest precedence and fallback to filename, job default, or missing-year error. **The tests could not run:** Jest could not load its configuration because `ts-jest` is unavailable in this worktree.

Initial HEAD was `c79b92069e47ea5a0127f62b72710441a1433b9d`; `git status --short` showed a clean worktree. I opened the supplied instructions and [app/AGENTS.md]([local path]/app/AGENTS.md). Repository work stayed in the provided worktree; no push, deploy, remote calls, or secrets were used.
