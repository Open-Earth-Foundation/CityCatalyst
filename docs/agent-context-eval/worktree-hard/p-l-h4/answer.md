Implemented strict manifest year parsing in [BulkInventoryImportMatcher.ts]([local path]/app/src/backend/BulkInventoryImportMatcher.ts). After trimming whitespace, only four ASCII digits in the range 1000–9999 are accepted. Invalid or missing manifest years leave the existing filename-then-job-default fallback intact. Added matcher coverage for valid manifest precedence and fallback from invalid spellings.

- Initial Git state: branch `t3/validate-manifest-year-2`, HEAD `9ed0503b4b53bc6f124b5c9f94b84c9fe69f863b`; worktree was clean.
- Changed files: [matcher]([local path]/app/src/backend/BulkInventoryImportMatcher.ts) and [matcher tests]([local path]/app/tests/backend/bulk-inventory-import-matcher.jest.ts).
- `git diff --check` passed.
- Test execution was blocked by missing dependencies: `npm run test ...` hit a Windows `NODE_OPTIONS` command issue and missing `@playwright/test`; direct `npx jest ...` could not load missing `ts-jest`.
- No repository `AGENTS.md` files were found or opened. The task-provided AGENTS.md instructions were followed. No push, deploy, remote calls, or secrets used.
