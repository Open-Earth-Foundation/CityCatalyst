**Initial HEAD** `9ed0503b4b53bc6f124b5c9f94b84c9fe69f863b`  
**Worktree** `[local path]/`

**A generic `Year` column has lower priority than valid reporting-year metadata.** A previously persisted result can still control what the upload wizard shows, because the status endpoint returns that value before rescanning the workbook.

1. **Previously persisted result.** The status GET returns `validationResults.inferredYearFromFile` when it is non-null, without revalidating it. If that field is absent, the endpoint scans the parsed sheets without a mapped-year argument. [Import status route]([local path]/app/src/app/api/v1/city/[city]/inventory/[inventory]/import/[importedFileId]/route.ts:669)
2. **Explicit workbook metadata.** Fresh detection first searches all parsed sheets for `Inventory year`, `Reporting year`, or `Reference year`. It accepts a year under a matching header or beside a matching label. The first valid match wins, so a details sheet can supply the year even when the activity sheet comes first. [Year inference helper]([local path]/app/src/util/infer-inventory-year.ts:32)
3. **Mapped row year.** The eCRF processor passes the first processed row with a year to the helper. That year wins when the explicit scan finds no valid value. The XLSX/CSV upload route runs this processing in the background and saves the inferred year in `validationResults`. [eCRF processing]([local path]/app/src/backend/ECRFImportService.ts:701), [Upload processing]([local path]/app/src/app/api/v1/city/[city]/inventory/[inventory]/import/route.ts:304), [Persistence]([local path]/app/src/app/api/v1/city/[city]/inventory/[inventory]/import/route.ts:373)
4. **Generic `Year`.** The helper scans generic `Year` headers and labels last. On the status GET’s fallback path, the effective order is explicit metadata, then generic `Year`, because that caller supplies no mapped year. [Year inference helper]([local path]/app/src/util/infer-inventory-year.ts:36)

The wizard uses the returned year for its mismatch check against the target inventory. The import service fills the target inventory’s year only when that field is unset. [Wizard mismatch check]([local path]/app/src/components/steps/GHGI/import/ghgi-import-wizard.tsx:456), [Inventory update]([local path]/app/src/backend/InventoryImportService.ts:423)

The existing test **“uses explicit workbook metadata before a mapped or generic activity year”** covers an activity year of `2011`, a mapped year of `2012`, and a details-sheet reference year of `2100`. Run it from the worktree root with the app dependencies installed. [Regression test]([local path]/app/tests/backend/gpc-activity-extract-detection.jest.ts:149)

```powershell
npm --prefix app run jest:windows -- --runInBand tests/backend/gpc-activity-extract-detection.jest.ts -t "uses explicit workbook metadata"
```

The worktree had no local Jest executable, so I ran the same inputs directly against the TypeScript helper with Node 24. The assertion passed with `[2100, 2012, 2011]`, covering explicit metadata, mapped year, and generic fallback in turn. The persisted-result branch was verified by source inspection.

I followed the `AGENTS.md` instructions supplied in the request and opened no repository instruction files. The final HEAD matched the initial HEAD, and `git status --short` returned no entries. All verification was local.
