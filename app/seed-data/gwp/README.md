# Global Warming Potential (GWP) seed data

Recorded source: [GHG Protocol Global Warming Potential Values](https://ghgprotocol.org/sites/default/files/2024-08/Global-Warming-Potential-Values%20%28August%202024%29.pdf).
AR5 values were historically attributed to the February 2016 GHG Protocol sheet;
AR6 values are attributed to GHG Protocol / IPCC AR6. These references are recorded
provenance, not a fresh verification of every published factor.

[`gwp.csv`](./gwp.csv) contains 14 gas identifiers per version:

- `gas`: chemical formula used for lookup (e.g. `CCl3F`).
- `gwp_version`: `ar5` or `ar6`, matching `Inventory.globalWarmingPotentialType`.
- `co2eq_per_kg`: multiplier converting gas mass in kg to kg CO2e.
- `co2eq_years`: time horizon, currently `100` for every row.

The [`gas-to-co2eq` seeder](../../seeders/20240112083330-gas-to-co2eq.cjs)
upserts these rows into `GasToCO2Eq` using `(gas, gwp_version)` as the key.
The CSV's presence does not establish that a running database has been seeded.
[`CalculationService`](../../src/backend/CalculationService.ts) selects factors
by the inventory's GWP version, defaulting missing or unknown versions to `ar5`.

CH4 uses 28 for AR5 and 27.9 for AR6. There is one CH4 entry per version;
the seed does not distinguish fossil and non-fossil methane. The legacy
[Carbon Footprint transformation](../emissions_factors/scripts/CarbonFootprint_2023_scope2.py)
uses CH4 = 29.8 when deriving gas masses from CO2e, so recombining those masses
with this seed's AR6 factor does not exactly reproduce the original CO2e.
