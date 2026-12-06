Initial Git HEAD was `c79b92069e47ea5a0127f62b72710441a1433b9d`. The exact worktree path reported by Git was `[local path]/`.

**Explicit reporting-year metadata takes priority over an activity-sheet `Year` during fresh workbook inference.** The status endpoint gives a previously saved inference first priority, so an older upload can still display its stored year.

| Priority | Source | Current behavior |
|---|---|---|
| 1 | Previously persisted result | `GET …/import/[importedFileId]` returns `validationResults.inferredYearFromFile` when it is non-null. If it is absent, the endpoint scans the parsed sheets without supplying a mapped year. [Status route](<[local path]/app/src/app/api/v1/city/[city]/inventory/[inventory]/import/[importedFileId]/route.ts:669>) |
| 2 | Explicit workbook metadata | Fresh inference looks across the sheets for a valid `Inventory year`, `Reporting year`, or `Reference year` in a column or adjacent label/value cells. A details sheet can supply the year even when it follows the activity sheet. [Year inference helper]([local path]/app/src/util/infer-inventory-year.ts:32) |
| 3 | Mapped row year | The eCRF processor reads the year from the detected year column or a recognized header and passes the first populated processed-row year to the helper. [Row year extraction]([local path]/app/src/backend/ECRFImportService.ts:427), [Inference call]([local path]/app/src/backend/ECRFImportService.ts:701) |
| 4 | Generic `Year` | The helper scans for a generic `Year` header or label after the higher-priority sources are exhausted. [Year inference helper]([local path]/app/src/util/infer-inventory-year.ts:32) |

The eCRF upload route validates and parses the workbook, passes the sheets and detected columns to `processECRFFile`, and saves the returned year on the imported-file record. That saved value is what the status endpoint reads on subsequent requests. [Upload processing](<[local path]/app/src/app/api/v1/city/[city]/inventory/[inventory]/import/route.ts:304>), [Result persistence](<[local path]/app/src/app/api/v1/city/[city]/inventory/[inventory]/import/route.ts:364>)

**Local verification.** The existing regression test asserts that `Reference year = FY 2100` beats mapped `2012` and generic `2011`, and that `2012` wins when the details sheet is absent. A separate API test covers returning a persisted `2021`. [Precedence test]([local path]/app/tests/backend/gpc-activity-extract-detection.jest.ts:149), [Persisted result test]([local path]/app/tests/api/import-routes.jest.ts:602)

Run the regression test from the worktree root on Windows once the app dependencies are installed.

```powershell
npm --prefix app run jest:windows -- --runInBand --no-cache --runTestsByPath tests/backend/gpc-activity-extract-detection.jest.ts
```

This worktree had no `node_modules`, so I ran the helper directly under Node `v24.22.1`. All three assertions passed, covering explicit, mapped, and generic precedence.

```powershell
node --input-type=module -e 'import assert from "node:assert/strict"; import {inferInventoryYearFromSheets as infer} from "./app/src/util/infer-inventory-year.ts"; const activity={headers:["Year"],rows:[{Year:2011}]}; const details={headers:["Value","Field"],rows:[{Value:"FY 2100",Field:"Reference year"}]}; assert.equal(infer([activity,details],2012),2100); assert.equal(infer([activity],2012),2012); assert.equal(infer([activity]),2011);'
```

I followed the shared instructions supplied in the task and explicitly read [app/AGENTS.md]([local path]/app/AGENTS.md). `git status --short` was clean before and after the review.
