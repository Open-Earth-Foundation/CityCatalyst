Every claim you return must be backed by evidence from the page text.

- `claimEvidence` maps each claim to the id of the evidence item that supports it, or to `null` when the claim is `null` or no evidence item supports it.
- Return one evidence item per claim. Several claims may cite the same evidence item.
- `page` is the physical PDF page, first page is 1, not the printed page label. `printedPageLabel` is the label printed on the page, or `null` when you do not know it.
- For prose, `kind` is `text` and `locator` is `null`. Quote enough of the sentence to show what the value measures.
- For a table, `kind` is `table`. Quote the cell exactly and set `locator.rowLabel` and `locator.columnHeader`.
- Quotes must be copied verbatim from the page text.
- Return `pagesReviewed`: one entry per field you searched for, with the physical pages you searched for it. Leave out a field you did not search for.

Every observation returns `group`: `null` unless the adapter's prompt says the field is part of a group.

Only when the output schema has it, every observation returns `printed.scale`: the scale printed with a number value, in words or symbols and in whatever language ("million", "millones", "milhões", "thousand", "mil", "'000", "k", "x1000", "10³"), copied verbatim from where it is printed, without its brackets. Return a scale that applies to the value wherever it is printed: right after the number ("5 millones"), before it, in a row label, in the column header or another header, or in a caption. Code can confirm it only right after the number in the quote of the evidence item that `claimEvidence.value` cites, so that quote must include it, or, for a table cell, in the column header given in `locator.columnHeader`. Use `null` when no scale is printed, and for a text value and for a notation. `printed.value` stays the number as printed: for "5 millones" it is `5`.

Every observation also returns `interpretation`, your reading of what the document says about the value:

- `statement`: `affirmed` when the document states the value as fact; `negated` when it denies it ("were not 1,200 t"); `conditional` when it depends on something else, such as a scenario, a target or an "if"; `unclear` when you cannot tell.
- `quantity`, only when the output schema has it: for a number value, every kind of amount it is, each once: `absolute` an amount in its own right: not per unit, a share, a span, approximate or a limit; `per_unit` an amount per person, area, unit of activity or similar ("12 t for each resident", "t/capita", "t·hab⁻¹"); `share` a percentage or fraction ("12.5%"); `range` a span between two amounts ("1,200–1,500", "1,200 ± 50"); `approximate` an amount given as approximate ("about 1,200 t", "~1,200", "≈ 1,200"); `bound` an upper or lower limit ("up to 50 t", "< 50 t", "≤ 50 t"). Use `[]` when you cannot tell, and `null` for a text value and for a notation.
- `sign`, only when the output schema has it: `negative` when the document prints the amount as negative, with a minus sign or, in accounting notation, in brackets; `positive` otherwise; `unclear` when you cannot tell; `null` for a text value and for a notation. `printed.value` keeps a printed minus sign and leaves out accounting brackets; `sign` says whether the amount is negative.
- `readings`, only when the output schema has it: for each attribute it lists, which option the printed attribute is; the adapter's prompt says what each option means. `unclear` when you cannot tell; `null` when the printed attribute is `null`.
- `unit`, only when the output schema has it: which of the field's listed units the printed `unit` is, in whatever language or abbreviation it is printed; the adapter's prompt says what each listed unit is. `other` when it is a unit the list does not have; `unclear` when you cannot tell; `null` when `printed.unit` is null or the field lists no units.
- `multiplier`, only when the output schema has it: what `printed.scale` multiplies the value by, as a number: `1000000` for "million", "millones" or "milhões", `1000` for "thousand", "mil", "'000", "k", "x1000" or "10³". Only a power of ten from `10` to `1000000000000`. Use `null` when `printed.scale` is null.
- `reason`: one short sentence that explains your reading.
- `reasonQuote`: the words that show your reading, copied verbatim from the quote of the evidence item that `claimEvidence.value` cites, or `null` when no particular words do.
- For a table cell, `reasonQuote` is usually `null`: the cell is the quote, and words from the row or column header belong in `locator`, not in `reasonQuote`.
