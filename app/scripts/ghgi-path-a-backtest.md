# GHGI Path A backtest (CC-950)

Engineering script. Product drops files and reads the report. Do not commit golden `.xlsx` files.

It runs each Path A file (exact eCRF, near-eCRF / Data Portal CRF, **CIRIS with an `eCRF_3` sheet**, and NICCDIES) through `GhgiIngestPlugin`, then compares **stored inventory values** to the answer key or to the source file.

CIRIS packs **without** `eCRF_3` are not accepted as Path A. The script still attempts candidate workbooks and reports failed ingestion; they are not valid scoring cases ([CC-1217](https://linear.app/openearth/issue/CC-1217)).

## Who does what

| Role | Action |
| --- | --- |
| Product | Add `.xlsx` files (and answer-key rows when you have control totals). Read `report.md`. |
| Engineering | Run the command after a Path A fix. Attach `report.md` to CC-950. |

## Prerequisites

- Work from `app/`
- Local Postgres with migrations applied
- An admin user in that database. `DEFAULT_ADMIN_EMAIL` selects an existing user by email; if absent or unmatched, the script falls back to the first admin
- The project identified by the `DEFAULT_PROJECT_ID` constant in `src/util/constants.ts` exists in the DB (default seed project; not an environment variable)

Use a disposable local database: cities have locodes `XX P950 …` and names `Path A backtest …`. They and their city/year inventories are reused, not deleted. Existing values in the selected backtest inventory are replaced before each import. New inventories use GPC BASIC and AR6.

## Command

From `app/` in Command Prompt:

```
npx tsx scripts/ghgi-path-a-backtest.ts --files "C:\Users\frank\Desktop\ingestion-script-files"
npx tsx scripts/ghgi-path-a-backtest.ts --files "C:\Users\frank\Desktop\Workspace\CIRIS Files"
```

`--files` is the folder of inventories. If omitted, the script looks for `./ingestion-script-files` relative to `app/`. CIRIS folders do not need the DPC answer-key workbook; those files are scored against `eCRF_3`. `.xlsm` is accepted (macros ignored).

Output:

```
app\reports\ghgi-path-a\<timestamp>\report.md
app\reports\ghgi-path-a\<timestamp>\report.json
```

Attach `report.md` to the ticket. Reports are local and gitignored. `report.json` also includes eCRF export recall, precision, value accuracy, total and `exportPass`: the script generates an export and reparses it against stored GPC values. These export metrics are absent from the Markdown table and do not affect its import `Pass`. Export pass requires ≥99% recall/precision and 100% value accuracy; inferred notation-only empty boxes outside the stored refs are filtered out.

## Folder layout

Keep the answer-key workbook in the same folder as the city files:

```
ingestion-script-files\
  Answer_Keys_and_Results_eCRF_DP4C.xlsx
  DPC_eCRF_Melbourne_2022 (1).xlsx
  DPC_eCRF_Sydney_2022.xlsx
  Banana_CRFFormat_2022_20261106.xlsx
```

The script ignores the answer-key workbook as an inventory. Every other `.xlsx` / `.xlsm` is a candidate (except Excel lock files `~$…`). If the answer-key workbook is missing, every file is scored against the source.

### Names it understands

| Kind | Example | How it is scored |
| --- | --- | --- |
| Data Portal / DPC | `DPC_eCRF_Sao_Paulo_2024_INPUT.xlsx` | Matched to the **Answer key** sheet by city name (`Sao_Paulo`, `Buenos_Aires`, …). `(1)` and `_INPUT` in the filename are fine. |
| CRFFormat (no key row) | `Banana_CRFFormat_2022_20261106.xlsx` | City = text before `_CRFFormat_`. Year = the four digits after that. Scored against the **source file**. Flag: `no workbook key row; scored against the source file`. |
| CityCatalyst export | `eCRF-inventory-MX MEX-2016.xlsx` | Treated as exact eCRF. Today only Mexico City is wired to a workbook row. |
| NICCDIES | Filename containing `NICCDIES` or `GHG-local` | Family `niccdies`; content must pass NICCDIES validation. Without a matched workbook key, scored against parsed source rows. |
| CIRIS (eCRF_3) | `A3-04_Boston_2023_CIRIS_slim.xlsx`, `CIRIS_BuenosAires_GEI_2020_CDP.xlsx`, `Boston, USA 2023 Final CIRIS (2025).xlsm` | Family `ciris`. City/year from the filename. Scored against **eCRF_3** GPC totals. Flag: `CIRIS; scored against eCRF_3`. |

## Add a file

**With a workbook total (DPC set)**

1. Put `DPC_eCRF_<City>_<year>.xlsx` in the folder.
2. Add a row on the **Answer key** sheet: city, file name, year, rows with values, notation mix, sector totals, file total, total excluding energy generation.
3. Ask engineering to rerun.

Sydney only started appearing once the file was in the folder; the row was already on the sheet.

**Without a workbook row (extra CRFFormat files)**

1. Name it `City_CRFFormat_<inventoryYear>_<yyyymmdd>.xlsx`.
2. Drop it in the folder.
3. Rerun. Totals are the sum of imported GPC values, excluding I.4.4, I.7.3, I.8.3, II.5.3, III.1.3–III.4.3 and VI.1 (`isOmittedGPCReference`). The stored total comes from the dashboard results service, which uses stored omission flags.

**CIRIS (eCRF_3)**

1. Put CIRIS workbooks (`.xlsx` or `.xlsm`) in a folder. Names should include `CIRIS` and a city + year (`A3-04_Boston_2023_CIRIS_slim.xlsx` or `CIRIS_BuenosAires_GEI_2020_CDP.xlsx`).
2. Rerun with `--files` pointing at that folder.
3. Only packs with `eCRF_3` are accepted; other CIRIS candidates appear as failed attempts. Totals are the imported GPC sum excluding omitted refs, same as CRFFormat.

## What the columns mean

| Column | Meaning | Pass bar |
| --- | --- | --- |
| Path | Format the plugin used (`near-ecrf`, `ecrf`, or `niccdies`; CIRIS is `ecrf`) | Must complete |
| Recall | Source-derived numeric or notation GPC refs that were stored | ≥ 99% |
| Precision | Stored numeric or notation GPC refs present in the parsed source | ≥ 99% |
| Value acc | Among GPC refs present on both sides, share of totals within 0.1% | 100% |
| Class | Stored rows that have a GPC ref | ≥ 98% |
| Stored t | Dashboard total (kg stored ÷ 1000) | — |
| Excl. energy t | Answer-key “total excluding energy generation”, or source sum without omitted refs | within 0.1% of stored t |
| Pass | All bars above | yes / no |

Recall, precision and value accuracy always use parsed source rows; workbook keys supply control totals, not per-ref expected values. Notation refs count toward recall/precision, but notation labels are not compared. A zero expected numeric value uses an absolute tolerance below 0.000001 tonnes.

Several eCRF_3 lines that share one GPC ref (for example I.1.1) count as **one** stored value. That matches how CityCatalyst saves data. Do not compare spreadsheet line count to GPC box count.

## Historical example: first DPC run

Command:

```
cd /d C:\Users\frank\Desktop\Workspace\oef\CityCatalyst-restored\app
npx tsx scripts/ghgi-path-a-backtest.ts --files "C:\Users\frank\Desktop\ingestion-script-files"
```

Illustrative summary from the earlier run (current output is a Markdown table; these results were not rerun for this documentation audit):

```
Ran 8 file(s).
Melbourne   near-ecrf  completed  100%  100%  100%  pass
Sydney      near-ecrf  completed  100%  100%  100%  pass
Sao Paulo   near-ecrf  completed  100%  100%  100%  pass
Buenos Aires … value acc 93.3%  pass no
```

Sydney **266,441 t** vs key **266,442 t** still passes (inside 0.1%). Buenos Aires fails because one GPC ref is outside 0.1%; the recorded 1 t city-total difference alone does not establish a total-tolerance failure.

## Historical example: add CRFFormat cities

Drop files such as:

```
Abbey_CRFFormat_2015_20261106.xlsx
Banana_CRFFormat_2022_20261106.xlsx
Egedal Kommune_CRFFormat_2015_20261106.xlsx
```

Rerun the same command. They show up at the bottom of `report.md` with the source-file flag. 6 Nov 2026 run: 17 files (8 DPC + 9 CRFFormat). Abbey, Banana, Egedal passed. **Abadia de Goiás** failed value accuracy (91.7%) with no workbook key.

## After a Path A code fix

1. Run the command.
2. Attach the new `report.md` on [CC-950](https://linear.app/openearth/issue/CC-950/upload-inventory-flow-automated-backtest-on-the-cc-951-golden-set).
3. If a row is marked `key?`, “no workbook key row”, or “CIRIS; scored against eCRF_3”, product checks the key or the file. If Pass is `no` with no key flag, treat it as an import bug.
