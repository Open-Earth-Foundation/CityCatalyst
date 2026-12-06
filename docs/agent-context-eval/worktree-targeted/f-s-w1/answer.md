A generic `Year` column on an activity sheet does not override valid reporting-year metadata during fresh eCRF detection. When the wizard reads an existing upload, the status endpoint gives a previously saved detection result precedence over a fresh scan.

**Upload and detection**

1. The upload POST validates the file, creates an `ImportedInventoryFile`, and schedules background processing for tabular uploads. In the eCRF branch, the processor parses the workbook, calls `ECRFImportService.processECRFFile`, and saves the inferred year in `validationResults.inferredYearFromFile`. [Upload route]([local path]/app/src/app/api/v1/city/[city]/inventory/[inventory]/import/route.ts:304)
2. The eCRF processor reads the detected year column on the primary sheet, or looks for a recognized year header when no column was mapped. It passes the first extracted row year and **all** parsed sheets to `inferInventoryYearFromSheets`. [Row year extraction]([local path]/app/src/backend/ECRFImportService.ts:428) · [Inference call]([local path]/app/src/backend/ECRFImportService.ts:701)
3. Fresh inference checks **explicit `Inventory Year`, `Reporting Year`, or `Reference Year` labels across all sheets → valid mapped year → generic `Year` across all sheets**. The explicit scan recognizes both column headers and label/value cells. Years must be integers from 1900 through 2100. Ambiguous ranges and fractional years are skipped. [Year inference helper]([local path]/app/src/util/infer-inventory-year.ts:1)
4. The status GET returns a non-null `validationResults.inferredYearFromFile` as stored. If absent, it scans whatever sheets the GET parsed, with no mapped-year argument. That fallback therefore checks explicit labels before generic `Year`. An older stored result can still surface even if a fresh scan would select a different year. [Status route]([local path]/app/src/app/api/v1/city/[city]/inventory/[inventory]/import/[importedFileId]/route.ts:669)

**Tests**

- The detection test puts the activity sheet first, supplies a mapped year of `2012`, and expects `2100` from explicit workbook metadata. With the details sheet removed, it expects `2012`. [Detection test]([local path]/app/tests/backend/gpc-activity-extract-detection.jest.ts:149)
- The status-route test checks that a stored `2021` is returned in `data.inferredYearFromFile`. [API test]([local path]/app/tests/api/import-routes.jest.ts:602)

Run the detection test from `app` in PowerShell with the existing local dependencies:

```powershell
$env:NODE_ENV = 'test'
node --experimental-vm-modules ./node_modules/jest/bin/jest.js --runInBand --no-cache --runTestsByPath tests/backend/gpc-activity-extract-detection.jest.ts
```

I inspected both tests but did not execute them. The worktree lacks the local Jest binary. Initial HEAD was `8896113ba44744e37dc059c31f610486f0237b84`. I explicitly read [app/AGENTS.md]([local path]/app/AGENTS.md) and followed the shared Windows instructions supplied in the request. No files changed.
