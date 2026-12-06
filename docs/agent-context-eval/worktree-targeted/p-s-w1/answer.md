A generic activity-sheet `Year` does not override valid reporting-year metadata during fresh tabular detection. The upload status endpoint can still show an older year if that year was already persisted.

1. **Explicit workbook metadata wins.** The detector scans the parsed sheets for `Inventory year`, `Reporting year`, or `Reference year`, either as a column header or as a label beside its value. It returns the first valid match in sheet order, so a details sheet can supply the year even when it follows the activity sheet. [Year inference helper]([local path]/app/src/util/infer-inventory-year.ts:32)
2. **The mapped year comes next.** The eCRF processor passes the first available year from its processed rows to the detector. If there is no valid explicit or mapped year, the detector scans the parsed sheets for a generic `Year` label or column. Valid years are integers from 1900 through 2100. Ambiguous ranges and fractional values are skipped. [eCRF processing]([local path]/app/src/backend/ECRFImportService.ts:701)
3. **A persisted year wins on status reads.** The tabular upload route validates and parses the file. On the eCRF path, it stores the inferred year in `validationResults.inferredYearFromFile`. The status GET returns that stored value whenever it is non-null. Otherwise it scans any sheets it reparsed, without passing a mapped-year argument. A stale stored value can therefore remain visible even if fresh detection would select the workbook metadata. [Upload processing](<[local path]/app/src/app/api/v1/city/[city]/inventory/[inventory]/import/route.ts:304>) · [Status GET](<[local path]/app/src/app/api/v1/city/[city]/inventory/[inventory]/import/[importedFileId]/route.ts:669>)

**Test coverage.** The existing regression test expects `Reference year = FY 2100` to beat both the mapped year and the activity-sheet `Year`. It also expects the mapped year `2012` to win when the details sheet is removed. This test exercises the helper directly. Jest dependencies were absent from the prepared worktree, so I inspected the assertions without running the suite. With dependencies already present, run this from `app`. [Regression test]([local path]/app/tests/backend/gpc-activity-extract-detection.jest.ts:149)

```powershell
$env:NODE_ENV = 'test'
node --experimental-vm-modules ./node_modules/jest/bin/jest.js --runInBand --no-cache --runTestsByPath tests/backend/gpc-activity-extract-detection.jest.ts
```

Initial HEAD was `811cce4589105a29af68390257c30a1c9f2a9818`. I read the supplied shared instructions and the repository’s [app/AGENTS.md]([local path]/app/AGENTS.md). The worktree was clean before and after the review.
