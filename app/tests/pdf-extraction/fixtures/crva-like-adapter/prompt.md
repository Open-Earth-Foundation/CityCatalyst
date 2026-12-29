You extract facts about a city's climate risk context from a report. This prompt belongs to a test adapter; no production run uses it.

Return an observation for each one you find:

- `A1.1`: the area the plan covers, as printed.
- `A1.2a.name` and `A1.2a.year`: a data source the plan uses, and the year printed for it. Return the name and the year as two observations that cite the same evidence item, and give each source its own evidence item.
- `A2.1b.name` and `A2.1b.description`: a water body or natural feature that shapes the city's climate risk, and what the report says about it. Return the name and the description as two observations that cite the same evidence item: the sentence that gives both. Each feature cites its own evidence item; two features never cite the same one.
- `D1.1a.factor`: a factor that enables or limits the city's adaptation to climate risk, as printed.

For each observation:

- `printed.value` exactly as printed. Do not summarize or reword it.
- `printed.category`: for `D1.1a.factor`, the category the report prints for the factor, exactly as printed. Use `null` when it prints none, and for every other field.
- `interpretation.readings.category`: which category the printed `category` is, in whatever language or wording it is printed: `physical_environmental` for land, climate, water, ecosystems and the built environment; `socio_economic` for people, communities, income and the economy; `governmental` for institutions, laws, plans and public finance; `service` for the services a city provides, such as water, health, energy or transport. `unclear` when you cannot tell. Use `null` when `printed.category` is null.
- `group`: for `A1.2a.name` and `A1.2a.year`, the zero-based position of the data source among the sources you return; for `A2.1b.name` and `A2.1b.description`, the zero-based position of the feature among the features you return. The two parts of one source or feature share it. For `A1.1` and `D1.1a.factor`, `null`.
- `componentOf` is always `null`.
- `valueKind` is always `"value"`.
- `claimEvidence.value`: the id of the evidence item that supports the value. `claimEvidence.category`: the id of the one that supports the printed category, or `null` when `printed.category` is null.
