# IPCC Emissions Factor Database (EFDB)

**Date accessed**: 2023-08-28

This is a historical provenance record for the checked-in [EFDB_US.csv](./EFDB_US.csv) snapshot. The access instructions, database description and copyright excerpt below were recorded with that snapshot; the current website and terms have not been reverified.

**Publisher**: [IPCC](https://www.ipcc.ch/)

**Data source**: [EFDB](https://www.ipcc-nggip.iges.or.jp/EFDB/main.php)

**Copyright**: [copyright](https://www.ipcc.ch/copyright/)
>You may freely download and copy the material contained on this website for your personal, non-commercial use, without any right to resell or redistribute it or to compile or create derivative works there from, subject to more specific restrictions that may apply to specific materials.

## Recorded access procedure (2023)
Access the [EFDB](https://www.ipcc-nggip.iges.or.jp/EFDB/main.php), go to `Basic Search` and search for `"United States" "USA"` in the `Region`.

[how to search the database](https://www.ipcc-nggip.iges.or.jp/EFDB/help.php)

## Description
EFDB is a database on various parameters to be used in calculation of anthropogenic emissions by sources and removals by sinks of greenhouse gases. It covers not only the so-called "emission factors" but also the other relevant parameters. For convenience sake, however, the term "Emission Factor" or its abbreviation "EF" is sometimes used to represent parameters in this database generally.

## Repository processing

The [US processing script](../../scripts/EFDB_US.py) reads this CSV and writes to `app/seed-data/emissions_factors/data_processed/EFDB_US/`. Its relative input/output paths assume the working directory is `app/seed-data/emissions_factors/scripts/`. It selects descriptions containing `emission factor` and a configured subset of IPCC 2006 categories, retains regions exactly matching `United States of America` or `USA` after whitespace/case normalization, and maps selected categories to GPC references. The raw snapshot also contains other parameters, such as municipal solid waste generation rates.
