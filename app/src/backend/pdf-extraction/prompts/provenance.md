Every claim you return must be backed by evidence from the page text.

- `claimEvidence` maps each claim to the id of the evidence item that supports it, or to `null` when the claim is `null` or no evidence item supports it.
- Return one evidence item per claim. Several claims may cite the same evidence item.
- `page` is the physical PDF page, first page is 1, not the printed page label. `printedPageLabel` is the label printed on the page, or `null` when you do not know it.
- For prose, `kind` is `text` and `locator` is `null`. Quote enough of the sentence to show what the value measures.
- For a table, `kind` is `table`. Quote the cell exactly and set `locator.rowLabel` and `locator.columnHeader`.
- Quotes must be copied verbatim from the page text.
- Return `pagesReviewed`: one entry per field you searched for, with the physical pages you searched for it. Leave out a field you did not search for.
