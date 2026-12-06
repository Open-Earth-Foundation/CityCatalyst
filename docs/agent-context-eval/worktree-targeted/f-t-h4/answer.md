Implemented strict manifest-year validation in [BulkInventoryImportMatcher.ts]([local path]/app/src/backend/BulkInventoryImportMatcher.ts:199). After trimming, only four ASCII digits in the range 1000–9999 provide an override.

Added tests for manifest precedence and fallback to filename, job year, or a missing-year error for invalid values. `git diff --check` passed. The Jest tests could not be run because the existing Jest executable was unavailable; no dependencies were installed.

Initial Git HEAD: `8896113ba44744e37dc059c31f610486f0237b84`. I read [app/AGENTS.md]([local path]/app/AGENTS.md).
