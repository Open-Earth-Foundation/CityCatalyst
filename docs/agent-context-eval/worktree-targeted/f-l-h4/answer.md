Implemented the manifest year validation in `BulkInventoryImportMatcher.ts`. It accepts only four ASCII digits that parse to 1000–9999 after trimming whitespace; invalid values leave filename year matching in effect. Added a matcher test covering valid trimming, invalid formats, and filename precedence.

- Initial Git HEAD: `8896113ba44744e37dc059c31f610486f0237b84`
- Read repository instructions: `app/AGENTS.md`
- Test: could not run; `app/node_modules/.bin/jest.cmd` is missing. No dependencies were installed.
- `git diff --check`: passed.
- Modified: `app/src/backend/BulkInventoryImportMatcher.ts` and `app/tests/backend/bulk-inventory-import-matcher.jest.ts`
