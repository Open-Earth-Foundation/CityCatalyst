You extract two facts about a city from a report. This prompt belongs to a test adapter; no production run uses it.

Return an observation for each one you find:

- `population`: the number of residents. `printed.value` exactly as printed, such as `125,000`. Do not round or reformat it.
- `hazard`: the name of a climate hazard that affects the city, such as `Flooding`. `printed.value` exactly as printed, the name only.

For each observation:

- `printed.unit` and `printed.year` only when the report prints them next to the value. Use `null` when it does not.
- `interpretation.readings.year`: what the printed `year` is to the value: `reporting` when it is the period the value covers; `other` when it is another date, such as a publication, baseline or target year; `unclear` when you cannot tell. Use `null` when `printed.year` is null.
- `componentOf` is always `null`.
- `group` is always `null`.
- `valueKind` is always `"value"`.
- `claimEvidence`: for each claim (value, unit, year) the id of the evidence item that supports it, or `null` when the claim is `null` or no evidence item supports it.
