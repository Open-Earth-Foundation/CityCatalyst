Updated the CSV-to-match entry point in [BulkInventoryImportMatcher.ts]([local path]/app/src/backend/BulkInventoryImportMatcher.ts) to accept only four ASCII digits from `1000` through `9999` after the existing cell trimming. Invalid values now leave the manifest year unset, allowing filename and job-year fallback.

Added precedence and fallback cases in [bulk-inventory-import-matcher.jest.ts]([local path]/app/tests/backend/bulk-inventory-import-matcher.jest.ts), including scientific, hexadecimal, fractional, signed, missing and `FY 2022` inputs. Filename parsing and non-year columns were unchanged.

- Initial HEAD: `9ed0503b4b53bc6f124b5c9f94b84c9fe69f863b`; branch `t3/strict-manifest-year-parse`; worktree initially clean.
- Local instruction files opened: none found by the repository `AGENTS.md` search. The supplied instructions were followed.
- Verification: `npm run jest:windows -- --runInBand tests/backend/bulk-inventory-import-matcher.jest.ts` could not run because `ts-jest` is missing from the worktree’s dependencies. The added tests remain unverified.
- No push, deployment, remote repository calls, or secrets were used.
