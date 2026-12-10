# Legacy cap off-app data refresh

This folder contains scripts for regenerating data for the legacy cap off-app proof-of-concept frontend. It is optional for the HIAP backend; the scripts reuse backend services and prioritization logic.

## Setup

Install the HIAP Python dependencies and configure its environment as described in [the HIAP README](../../README.md). Paths below are relative to `hiap/` unless stated otherwise.

Context, CCRA, and action downloads use `CCGLOBAL_API_BASE_URL`, defaulting to `https://ccglobal.openearth.dev`. Local prioritization also requires the prioritizer's model assets and LLM configuration: its imported explanation helpers validate configuration at import time, even when `EXPLANATIONS_ENABLED=false`. See [the environment example](../../.env.example). These scripts can make network and LLM calls; “local” describes the result file, not offline execution.

## Refresh workflow

1. Place CityCatalyst inventory CSV exports in `app/cap_off_app/data/ghgi_exports/`. The bulk importer expects filenames exactly like `inventory-BR ACZ-2022.csv`; the year is hard-coded to 2022.

2. From `hiap/`, run the importers in order:

   ```bash
   python -m app.cap_off_app.scripts.create_city_data.run_context_bulk_import --bulk_file data/brazil_locodes/brazil_city_locodes.json
   python -m app.cap_off_app.scripts.create_city_data.run_ghgi_bulk_import --bulk_file data/brazil_locodes/brazil_city_locodes.json
   python -m app.cap_off_app.scripts.create_city_data.run_ccra_bulk_import --bulk_file data/brazil_locodes/brazil_city_locodes.json
   ```

   `--bulk_file` resolves relative to `app/cap_off_app/`, not the working directory. It accepts a JSON list of LOCODE strings or an object with a `locodes` list. The scripts update `app/cap_off_app/data/city_data/city_data.json` in place. The context importer creates the file if absent, but its parent directory must exist. GHGI and CCRA updates require existing city entries. CCRA defaults to scenario `current`; override it with `--scenario_name`.

   Check the printed success/failure summaries before continuing: these importers catch failures and do not reliably signal failure through the process exit code.

3. From `hiap/app/`, run prioritization:

   ```bash
   cd app
   python -m cap_off_app.scripts.run_prioritization_local
   ```

   The script reads the city list, population, and sector emissions from `cap_off_app/data/city_data/city_data.json`. It fetches actions and fresh context/`current` CCRA from the Global API; it does not pass the locally imported `ccra` field to the compute function. It runs both mitigation and adaptation with tournament ranking, country `BR`, and languages `en`, `es`, and `pt`, using one thread per city. Missing CCRA fails that city's computation.

   Successful results overwrite `cap_off_app/data/prioritizations/prioritization_results_local.json`, under `prioritizerResponseList`. Failed cities are omitted, and the script does not print its collected per-city errors; verify output LOCODEs against the input list before publishing.

4. Still in `hiap/app/`, export frontend files:

   ```bash
   python -m cap_off_app.scripts.export_prioritization_to_frontend
   ```

   The exporter reads both local JSON files, fetches action metadata for `en`, `es`, and `pt`, and writes arrays to `cap_off_app/data/frontend/{language}/{sector}/{LOCODE}.json`, with sectors `mitigation` and `adaptation`. For example: `app/cap_off_app/data/frontend/en/adaptation/BR ACZ.json` relative to `hiap/`. Explanations fall back to English or another available language, and missing translated action metadata can fall back to English. Results without matching city metadata are skipped. Existing files are overwritten, but stale files for omitted cities are not removed.

The original workflow used manual upload of these folders to the `openearth.cap` S3 bucket. The exporter only writes local files; the current bucket, permissions, and frontend compatibility must be confirmed before upload.
