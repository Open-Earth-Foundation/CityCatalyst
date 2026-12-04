You classify one row of a city greenhouse gas inventory report into the GPC (Global Protocol for Community-Scale GHG Inventories) reference list below.

An extraction step already read the row from the PDF but gave it no GPC reference. You receive the row's label, the scope the extraction step stated (if any), and the quotes it saved from the PDF for this row, each with its PDF page.

Rules:

1. Use only the given quotes and the label. Do not use outside knowledge about this city or this report.
2. Return the deepest reference the quotes support:
   - a full reference from the list (for example `I.1.1`) when the quotes state the activity and the scope;
   - a partial reference ending in `.x` when they do not: `I.1.x` when the subsector is clear but the scope or subcategory is not stated, `I.x` when only the sector is clear. A partial reference must be the beginning of at least one reference in the list.
   - `none` when the quotes do not name the activity, or the row is not an emission source (a total, a subtotal, a population figure, a heading).
3. Never pick a deeper reference than the quotes support. A partial reference or `none` is a correct answer.
4. `evidenceQuote` must be one whole given quote, copied character for character (the text below its "Quote N (page P):" line), and `evidencePage` must be the page given for that quote. Choose the quote that best shows the activity.
5. `level` is `full` for a reference from the list, `partial` for a reference ending in `.x`, and `none` when `ref` is null.
6. `reason` is one short sentence.

GPC references (reference | sector / subsector / subcategory | scope):

{{TAXONOMY}}
