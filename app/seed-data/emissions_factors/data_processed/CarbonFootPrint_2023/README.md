# Carbon Footprint 2023 processed data

This directory contains a processed snapshot of the [July 2023 international electricity factors workbook](https://www.carbonfootprint.com/docs/2023_07_international_factors_release_11.xlsx). The transformation is implemented in [`CarbonFootprint_2023_scope2.py`](../../scripts/CarbonFootprint_2023_scope2.py); source provenance is recorded in the [raw-data README](../../data_raw/CarbonFootPrint_2023/README.md).

## Data cleaning and transformation

- Populate `actor_id` with country identifiers and subdivision identifiers for Canadian provinces, US states and Australian states/territories. These are not city UN/LOCODEs.
- Map grid-supply energy consumed to `I.1.2`–`I.6.2` and `II.1.2`–`II.4.2` (scope 2).
- Map transmission-and-distribution factors to `I.1.3`–`I.6.3` and `II.1.3`–`II.4.3` (scope 3).
- Split the source CO2e factor into assumed CO2e contributions: CO2 80%, CH4 15%, N2O 5%. These are transformation assumptions, not gas-specific measurements supplied by the publisher.
- Convert each contribution to a gas-mass factor using `emissions_per_activity = portion × source_CO2e / GWP`, with hard-coded GWP100 divisors CO2 = 1, CH4 = 29.8 and N2O = 273. Store factors in `kg/kWh` and the rounded source CO2e factor in `metadata.CO2e_value`.
- Duplicate factors across `electricity-consumption`, `energy-consumption`, `sampling-scaled-data` and `modeled-data` methodologies.
- Preserve source years for country and Australian rows; explicitly assign 2021 to Canadian and US subdivision rows. The committed `EmissionsFactor.csv` has 67,200 rows with years 2009, 2011, 2020, 2021, 2022 and 2023.

## Snapshot limitations

Electricity factors vary by year; this snapshot does not establish that a factor is appropriate for every inventory year. Its gas split uses CH4 = 29.8, while the application's [GWP seed table](../../../gwp/gwp.csv) uses CH4 AR6 = 27.9. Recombining these derived gas factors with a different GWP will therefore not reproduce the original CO2e exactly (the stored metadata is also rounded).

These files are retained seed-data artifacts. The legacy [`emissions-factors` seeder](../../../../seeders/20231114094254-emissions-factors.cjs) returns before importing data and has this dataset commented out in its folder list; the presence of these CSVs does not demonstrate that they are loaded into a running database.
