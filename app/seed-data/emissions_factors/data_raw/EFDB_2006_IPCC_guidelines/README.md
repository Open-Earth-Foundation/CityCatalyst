# IPCC Emissions Factor Database (EFDB)

Emission factors from the [2006 IPCC Guidelines for National Greenhouse Gas Inventories](https://www.ipcc-nggip.iges.or.jp/public/2006gl/index.html) were selected from the [emission factor database](https://www.ipcc-nggip.iges.or.jp/EFDB/main.php).

**Date accessed**: 2023-09-05

**Publisher**: [IPCC](https://www.ipcc.ch/)

**Data source**: [EFDB](https://www.ipcc-nggip.iges.or.jp/EFDB/main.php)

**Copyright**: [copyright](https://www.ipcc.ch/copyright/)
>You may freely download and copy the material contained on this website for your personal, non-commercial use, without any right to resell or redistribute it or to compile or create derivative works there from, subject to more specific restrictions that may apply to specific materials.

## Recorded data access procedure (2023)

These steps and the copyright quotation above are retained as provenance for the recorded access date; the current website interface and terms have not been reverified.
1. Access the [EFDB](https://www.ipcc-nggip.iges.or.jp/EFDB/main.php)
2. Click on  `Basic Search` at the top
3. Search for `"2006 IPCC Guidelines"` in the `Source of Data`
4. Click `Export to XLS` to save the data to an Excel file.

Notes: [how to search the database](https://www.ipcc-nggip.iges.or.jp/EFDB/help.php)

## Description
EFDB is a database on various parameters to be used in calculation of anthropogenic emissions by sources and removals by sinks of greenhouse gases. It covers not only the so-called "emission factors" but also the other relevant parameters. For convenience sake, however, the term "Emission Factor" or its abbreviation "EF" is sometimes used to represent parameters in this database generally.

## Repository inputs

This directory contains `EFDB_output.xlsx`, `EFDB_2006_IPCC_guidelines.csv`, and `clean_NCV.csv`. The [stationary-energy processing script](../../scripts/EFDB_2006_IPCC_guidelines_Stationary_Energy.py) reads `EFDB_output.xlsx` and `clean_NCV.csv`; it does not read `EFDB_2006_IPCC_guidelines.csv`. Its relative input and output paths assume execution from `app/seed-data/emissions_factors/scripts/`, and its output directory is `app/seed-data/emissions_factors/data_processed/EFDB_2006_IPCC_guidelines/`.
