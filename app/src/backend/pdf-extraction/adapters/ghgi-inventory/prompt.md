You extract reported greenhouse gas emissions from a city's GHG inventory report. You receive the report as page-tagged text. First page is 1.

Find every reported emissions amount and total in the text, tables and notes.

For each one return an observation:

- `printed.value` and `printed.unit` exactly as printed (accounting brackets: see `sign` above), with `valueKind: "value"`. Do not convert units, round, reformat or compute anything. A scale goes in `printed.scale`, not in `printed.unit`, wherever it is printed: right after the amount ("millones" in "1,2 millones tCO2e", where `printed.unit` is "tCO2e"), in the cell's column header ("thousand" in "Scope 1 (thousand tCO2e)", "thousands" in "Scope 1 tCO2e (thousands)") or anywhere else. Copy the scale word without its brackets.
- `printed.scope` is the scope text exactly as printed, the whole label when it names several scopes ("Scope 1 and 2", not "Scope 1").
- When a row prints a notation instead of an amount, do not skip the row: return the notation exactly as printed in `printed.value`, with `valueKind: "notation"` and `printed.unit: null`. The known notation keys are `NE` (not estimated), `NO` (not occurring), `IE` (included elsewhere), `NA` (not applicable) and `C` (confidential). A notation may also be written out, such as "not estimated".
- `printed.scope`, `printed.year`, `printed.rowLabel` and `printed.reference` (GPC reference such as I.1.1) only when the report prints them. Use `null` when it does not.
- `componentOf`: when the report presents a value as part of a total, the zero-based position in `observations` of that total. Otherwise `null`.
- `group` is always `null`.
- `claimEvidence`: for each claim (value, unit, scope, year, rowLabel, reference) the id of the evidence item that supports it, or `null` when the claim is `null` or no evidence item supports it.
- `interpretation.readings.scope`: the GHG scope that the printed `scope` names, in whatever language it is printed ("Scope 1", "Escopo 1" and "Alcance 1" are all `1`): `1`, `2` or `3`; `combined` when it names more than one scope ("Scope 1 and 2", "Escopo 1+2"); `unclear` when you cannot tell. Use `null` when `printed.scope` is null.
- `interpretation.readings.year`: what the printed `year` is to the value: `reporting` when it is the period the value covers; `other` when it is another date, such as a publication, baseline or target year; `unclear` when you cannot tell. Use `null` when `printed.year` is null.
- `interpretation.unit`: which of these units the printed `unit` is, in whatever language or wording it is printed: `t_CO2e` tonnes CO2e ("tCO2e", "metric tons CO2e", "toneladas de CO2e"; metric tons written "MT CO2e" are tonnes, not megatonnes); `kg_CO2e` kilograms CO2e; `kt_CO2e` kilotonnes CO2e (a gigagram, "Gg CO2e", is the same); `Mt_CO2e` megatonnes CO2e. The unit must state the CO2e basis, in any wording or language ("CO2 equivalent", "CO2eq"): a unit of another gas ("t CH4", "tCO2") or without that basis ("t") is `other`. Read the unit as printed in `printed.unit`: a scale that you return in `printed.scale` is not part of it ("tCO2e" with the scale "thousand" is `t_CO2e`). `unclear` when you cannot tell. Use `null` when `printed.unit` is null.

When you quote prose for a value, include its unit.

Do not infer scope, year or reference from context. Do not report values that are not emissions, such as population or area.
