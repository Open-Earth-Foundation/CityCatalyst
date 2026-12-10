# Carbon Footprint 2023 raw data

This directory retains the July 2023 release 11 workbook of international grid electricity factors published by Carbon Footprint Ltd. It includes country factors and subdivision factors for Canada, the US and Australia, expressed as kgCO2e per kWh. This is a historical source snapshot; factor years vary and the release year does not imply that every factor represents 2023.

**Date accessed (recorded provenance)**: 2024-05-10

**Publisher**: [Carbon Footprint Ltd](https://www.carbonfootprint.com/)

**Data source (recorded URL)**: [International electricity factors](https://www.carbonfootprint.com/international_electricity_factors.html)

**Copyright / reuse (historical provenance)**: The original README recorded the publisher's statement that its factors were open source and could be referenced for company reporting. Current reuse terms have not been independently verified in this repository audit; consult the publisher's data-source page for applicable terms.

## Source workbook

The retained file is [`2023_07_international_factors_release_11.xlsx`](./2023_07_international_factors_release_11.xlsx). Its recorded download URL is [July 2023 release 11](https://www.carbonfootprint.com/docs/2023_07_international_factors_release_11.xlsx); availability has not been rechecked.

The workbook describes factors collated from other sources and factors calculated from electricity fuel mixes where other factors were unavailable. Its `Info` sheet contains source context; individual factor years and references should be considered when choosing data for an inventory.

## Repository processing

[`CarbonFootprint_2023_scope2.py`](../../scripts/CarbonFootprint_2023_scope2.py) reads the country, Canadian province, US state and Australian state sheets. It processes grid-supply factors as scope 2 and transmission-and-distribution factors as scope 3; it does not process every sheet or the country residual-mix column. Its relative input/output paths assume execution from `app/seed-data/emissions_factors/scripts/`.

The script derives gas-specific factors using assumed CO2e contributions of CO2 80%, CH4 15% and N2O 5%, divided by hard-coded GWP values 1, 29.8 and 273 respectively. These gas splits are processing assumptions, not publisher-supplied gas measurements. See the [processed-data README](../../data_processed/CarbonFootPrint_2023/README.md) for mappings and limitations.

These retained files do not establish deployment or database contents. The legacy [emissions-factors seeder](../../../../seeders/20231114094254-emissions-factors.cjs) returns before importing data and has this dataset commented out in its folder list.
