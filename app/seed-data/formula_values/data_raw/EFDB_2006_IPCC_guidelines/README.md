# IPCC Emissions Factor Database (EFDB)

Emission factors from the [2006 IPCC Guidelines for National Greenhouse Gas Inventories](https://www.ipcc-nggip.iges.or.jp/public/2006gl/index.html) were selected from the [emission factor database](https://www.ipcc-nggip.iges.or.jp/EFDB/main.php).

**Date accessed**: 2023-09-05

**Publisher**: [IPCC](https://www.ipcc.ch/)

**Data source**: [EFDB](https://www.ipcc-nggip.iges.or.jp/EFDB/main.php)

**Copyright**: [copyright](https://www.ipcc.ch/copyright/)
>You may freely download and copy the material contained on this website for your personal, non-commercial use, without any right to resell or redistribute it or to compile or create derivative works there from, subject to more specific restrictions that may apply to specific materials.

## Recorded download procedure (2023)

These steps document the original acquisition; the current EFDB interface and linked copyright terms have not been reverified.
1. Access the [EFDB](https://www.ipcc-nggip.iges.or.jp/EFDB/main.php)
2. Click on  `Basic Search` at the top
3. Search for `"2006 IPCC Guidelines"` in the `Source of Data`
4. Click `Export to XLS` to save the data to an Excel file.

Notes: [how to search the database](https://www.ipcc-nggip.iges.or.jp/EFDB/help.php)

## Description
EFDB is a database on various parameters to be used in calculation of anthropogenic emissions by sources and removals by sinks of greenhouse gases. It covers not only the so-called "emission factors" but also the other relevant parameters. For convenience sake, however, the term "Emission Factor" or its abbreviation "EF" is sometimes used to represent parameters in this database generally.

## Use in this repository

This folder retains raw EFDB material for waste-sector formula parameters. The historical processing script [`EFDB_IPCC_Waste.py`](../../scripts/EFDB_IPCC_Waste.py) reads `EFDB_output.xlsx` using paths relative to its working directory (`formula_values/scripts/`). It writes `Publisher.csv`, `DataSource.csv`, `Methodology.csv`, `FormulaInputs.csv`, and `DataSourceFormulaInput.csv` under [`data_processed/EFDB_2006_IPCC_guidelines`](../../data_processed/EFDB_2006_IPCC_guidelines/). The script does not read the accompanying `EFDB_2006_IPCC_guidelines.csv` or `degree_utilization.csv`.

These are retained preparation assets, not an automatic database import. The legacy seeder [`20241011011356-formula-inputs.cjs`](../../../../seeders/20241011011356-formula-inputs.cjs) returns immediately in both `up` and `down`; its comments state that formula inputs are managed by the sync script. Running the seeder therefore does not load these CSVs.
