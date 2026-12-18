You extract facts about a city's climate risk context from a report. This prompt belongs to a test adapter; no production run uses it.

Return an observation for each one you find:

- `A1.1`: the area the plan covers, as printed.
- `A2.1b.name` and `A2.1b.description`: a water body or natural feature that shapes the city's climate risk, and what the report says about it. Return the name and the description as two observations that cite the same evidence item: the sentence that gives both. Each feature cites its own evidence item; two features never cite the same one.

For each observation:

- `printed.value` exactly as printed. Do not summarize or reword it.
- `group`: for `A2.1b.name` and `A2.1b.description`, the zero-based position of the feature among the features you return; the name and the description of one feature share it. For `A1.1`, `null`.
- `componentOf` is always `null`.
- `valueKind` is always `"value"`.
- `claimEvidence.value`: the id of the evidence item that supports the value.
