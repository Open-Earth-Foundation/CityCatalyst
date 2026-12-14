Every claim you return must be backed by evidence from the page text.

- `claimEvidence` maps each claim to the id of the evidence item that supports it, or to `null` when the claim is `null` or no evidence item supports it.
- Return one evidence item per claim. Several claims may cite the same evidence item.
- `page` is the physical PDF page, first page is 1, not the printed page label. `printedPageLabel` is the label printed on the page, or `null` when you do not know it.
- For prose, `kind` is `text` and `locator` is `null`. Quote enough of the sentence to show what the value measures.
- For a table, `kind` is `table`. Quote the cell exactly and set `locator.rowLabel` and `locator.columnHeader`.
- Quotes must be copied verbatim from the page text.
- Return `pagesReviewed`: one entry per field you searched for, with the physical pages you searched for it. Leave out a field you did not search for.

Every observation returns `group`: `null` unless the adapter's prompt says the field is part of a group.

Every observation also returns `interpretation`, your reading of what the document says about the value:

- `statement`: `affirmed` when the document states the value as fact; `negated` when it denies it ("were not 1,200 t"); `conditional` when it depends on something else, such as a scenario, a target or an "if". A printed notation (such as "NO" or "NE") is `affirmed`: it reports the notation, it does not negate the value.
- `quantity`: for a number value, what kind of amount it is. `absolute` for an amount of the whole, a component row as well as a total; `per_unit` for an amount per person, per household, per area, per unit of activity or similar ("12 t for each resident"); `share` for a percentage or fraction; `range` for a span or bound ("between 100 and 200", "up to 50"). Use `null` for a text value and for a notation. An annual total in a "/yr" or "per year" column is `absolute`, not `per_unit`.
- `reason`: one short sentence that explains your reading.
- `reasonQuote`: the words that show your reading, copied verbatim from the quote of the evidence item that `claimEvidence.value` cites, or `null` when no particular words do.
- For a table cell, `reasonQuote` is usually `null`: the cell is the quote, and words from the row or column header belong in `locator`, not in `reasonQuote`.
