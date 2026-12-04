# Re-score of agent rows with no GPC reference (CC-1378)

Date: 2026-12-04. Ticket: [CC-1378](https://linear.app/openearth/issue/CC-1378). Follows the held-out agent baseline, [`heldout-agent-baseline-2026-12-01.md`](./heldout-agent-baseline-2026-12-01.md) (CC-1370).

Approve drops an agent row whose GPC reference is null and whose labels do not resolve to one (`gpc-reference-unresolved`). On held-out, such rows were 86 of the 137 rows lost (CC-1370). Stefania's idea #2 asked what recall would be if those rows were kept at the most detailed level the document supports. This run measures that on the existing agent outputs. It does not change approve or the production import.

## Result in three lines

- **Classifying the rows adds almost nothing.** On the 7 fully held-out cases recall goes from 64.3% to 64.9%; on all 9 cases from 53.1% to 53.6%. On tuning it goes from 85.9% to 88.9%, all of it from C-019.
- **Most accepted references cannot be written.** Of 104 references the code accepted on held-out, only 19 could be written into the envelope: 55 are sector-only partials (`II.x`), which the envelope has no form for, and 30 are full references the envelope schema does not list (for example `III.1.3`, `VI.1`). The checks rejected nothing; what is lost is how an accepted answer can be written.
- **Even the optimistic bound is low.** Counting every missed key row that some null-reference row matches by value and scope alone, recall would be 72.1% on the 7 fully held-out cases (59.5% on all 9). Part of that bound comes from coincidental small values.

Precision does not move on average (85% held-out, 98% tuning). C-031 loses precision (44% to 38%): the classified references add stored groups that the key does not have.

## Method

1. **Select.** Every agent row with `gpc_ref: null`, with the quotes saved as evidence for that row's fields (`app/scripts/gpc-classify/rows.ts`). Tuning: 82 rows (C-015 to C-021). Held-out: 122 rows (C-027 to C-036 without C-032; C-034 has no envelope because its PDF is encrypted).
2. **Classify.** One call per row to `gpt-6.1-sol` (reasoning effort medium) with the row label, its scope, its saved quotes and the pinned GPC reference table (`app/src/util/GHGI/data/gpc-reference-table.json`). The model returns the deepest reference the quotes support: a full reference, a partial (`I.1.x`, `I.x`) or none. The prompt is `app/scripts/gpc-classify/prompts/classify.md`.
3. **Check in code** (`app/scripts/gpc-classify/check.ts`). An answer is accepted only when the reference is in the table (or is a `.x` partial of one), the quote is one of the row's saved quotes character for character, and the page is that quote's page. Any failed check leaves the row without a reference.
4. **Write.** An accepted reference is written in the form the envelope schema allows: `I.1.x` as `I.1`. What approve then stores depends on the row's scope (`app/src/backend/ingestion-benchmark/pipelines/map-envelope.ts`). With a stated scope it stores the child with that scope (`I.1` scope 1 as `I.1.1`), so the agent's scope completes the reference. With a null scope it keeps the unsplit subsector (CC-1311), which scorer 3 matches to a key `I.1.x`, or drops it as `gpc-parent-superseded` when child rows came too. A sector-only partial (`II.x`) and a full reference missing from the schema enum have no envelope form and are not written.
5. **Score.** The benchmark scores the new folder with the unchanged approve and scorer (`--pipeline precomputed --rows-dir`).
6. **Upper bound** (`app/scripts/gpc-classify/upper-bound.ts`, no model call). Key rows that the standard score missed are matched to free null-reference rows by value (within the row tolerance) and scope (equal, or missing on either side). Each row is used at most once.

**Held-out rule.** The prompt and checks were built and inspected on tuning only, committed and tagged `cc-1378-frozen` (`4a5dd0fba`). Held-out was classified once at that tag. On held-out only counts and scores were read: no labels, quotes, values or references.

Prompt sha256 `aa991944f545565639b5785e24699e3758decc8b043dace62fdd33e3a2d6fdf0`; taxonomy sha256 `10d380bf96496c97ce8c3be5862667a424fc36678e43875811a2c1b4c3abe775`. Both are also in each run's `audit.json`.

## Results

Recall is the benchmark's mean row recall with failed attempts counted as 0 (the figure the CC-1370 report uses). Precision is the mean over scored attempts. Three attempts per case. The official and classified runs were both scored at `4a5dd0fba`.

### Held-out

| Case                       | Official recall | Classified recall | Upper bound | Official precision | Classified precision |
| -------------------------- | --------------- | ----------------- | ----------- | ------------------ | -------------------- |
| C-027                      | 90.9%           | 93.9%             | 90.9%       | 90.9%              | 93.9%                |
| C-028 (not fully held out) | 0.0%            | 0.0%              | 0.0%        | n/a                | n/a                  |
| C-029                      | 71.9%           | 71.9%             | 71.9%       | 93.2%              | 93.2%                |
| C-030                      | 87.7%           | 88.9%             | 88.9%       | 92.2%              | 92.3%                |
| C-031 (not fully held out) | 27.8%           | 27.8%             | 31.5%       | 44.4%              | 37.6%                |
| C-033                      | 72.7%           | 72.7%             | 72.7%       | 90.0%              | 90.0%                |
| C-034                      | 0.0%            | 0.0%              | 0.0%        | n/a                | n/a                  |
| C-035                      | 70.0%           | 70.0%             | 80.0%       | 87.5%              | 87.5%                |
| C-036                      | 57.1%           | 57.1%             | 100.0%      | 100.0%             | 100.0%               |
| **7 fully held-out**       | **64.3%**       | **64.9%**         | **72.1%**   | 92.3%              | 92.8%                |
| **All 9**                  | **53.1%**       | **53.6%**         | **59.5%**   | 85.5%              | 84.9%                |

C-028 stays `needs_review` in all attempts: its rows of II.3 disagree on whether they count in the total, which the classification does not change. C-034 has no envelope. Both count 0. The upper bound of C-027 is below its classified recall: in one attempt the classified row joined a reference the agent had already given, and the sum of the two now matches a key row. The bound compares single row values only. Precision means are over the cases with scored attempts (6 fully held-out, 7 of all 9).

### Tuning

| Case      | Official recall | Classified recall | Upper bound | Official precision | Classified precision |
| --------- | --------------- | ----------------- | ----------- | ------------------ | -------------------- |
| C-015     | 100.0%          | 100.0%            | 100.0%      | 97.7%              | 97.7%                |
| C-016     | 95.1%           | 95.1%             | 95.1%       | 96.1%              | 96.2%                |
| C-017     | 81.3%           | 81.3%             | 89.3%       | 98.0%              | 98.0%                |
| C-018     | 100.0%          | 100.0%            | 100.0%      | 100.0%             | 100.0%               |
| C-019     | 42.4%           | 63.6%             | 100.0%      | 100.0%             | 100.0%               |
| C-020     | 91.7%           | 91.7%             | 91.7%       | 91.7%              | 91.7%                |
| C-021     | 90.9%           | 90.9%             | 100.0%      | 100.0%             | 100.0%               |
| **All 7** | **85.9%**       | **88.9%**         | **96.6%**   | 97.6%              | 97.7%                |

### Rows

| Set      | Null-reference rows | Accepted | `model_none` | Other check failures | `call_failed` | Written | Written to a reference already present | Not written: sector-only | Not written: not in schema enum |
| -------- | ------------------- | -------- | ------------ | -------------------- | ------------- | ------- | -------------------------------------- | ------------------------ | ------------------------------- |
| Tuning   | 82                  | 75       | 7            | 0                    | 0             | 22      | 0                                      | 25                       | 28                              |
| Held-out | 122                 | 104      | 18           | 0                    | 0             | 19      | 9                                      | 55                       | 30                              |

No answer failed the quote, page or table checks. Every rejected row is one where the model itself answered `none`.

"Written to a reference already present" counts rows written to a reference the agent had already given in the same envelope; approve adds such rows into that reference's value, which can double count. Of the 9 on held-out, 8 are in C-028, which is not scored. The count is a lower bound: it does not catch two classified rows given the same reference, nor an `I.1` that approve stores as an `I.1.1` already present.

## Why the gain is small

These findings come from reading tuning rows; held-out was read only as counts.

- **Rows that span several subsectors.** Some document rows cover several subsectors at once, for example residential and commercial together (C-019, key row `I.1.1 + I.2.1`) or road, rail and off-road transport together (C-021, key row `II.1.x + II.2.x + II.5.x`). The prompt asks for the deepest reference the quotes support, so the model answers with the sector partial (`I.x`, `II.x`), and the envelope has no sector-only form. The scorer itself handles such key rows: it compares the key value with the sum of the stored groups under any of the listed references (`score.ts`, aggregate rows). Written under one of its subsectors (for example `I.1` with the row's scope), the row would score.
- **References missing from the envelope schema.** `app/benchmarks/pdf/schemas/ghgi-envelope.schema.json` lists no `III.x.3` and no `VI.1`, which the GPC table has. In C-017 the key scores `III.4.3` and `VI.1` as value rows (not in the total), and the model gives both references with exact quotes from the inventory's own reference column. Neither can be written, so both key rows stay missed.
- **Coincidental values in the bound.** C-019 rows of 0 and 4 kt match key rows of other subsectors by value alone. The upper bound counts them, so read it as a ceiling, not as reachable recall.

## What this means for the next step

Keeping null-reference rows through a classifier, as built here, does not recover the missed rows on held-out. Before any approve change is worth measuring again, two questions about how a row is written need an answer:

1. Should the envelope schema (and approve) accept the GPC table's `III.x.3` and `VI.1` references?
2. Should a row that spans several subsectors be written under one of them (for example its first listed subsector), so the scorer can compare it with a combined key row? That trades the "deepest supported reference" rule for a reference the evidence only partly supports.

Neither needs a new agent run; both can be tested on these same outputs. A new classification of held-out would need a new frozen prompt, tuned on tuning only.

## Cost

| Set      | Prompt tokens | Completion tokens (reasoning) | Cost at list price |
| -------- | ------------- | ----------------------------- | ------------------ |
| Tuning   | 229,808       | 11,159 (1,963)                | about US$ 0.57     |
| Held-out | 350,839       | 18,871 (4,791)                | about US$ 0.89     |

List price assumed: US$ 2 per million input tokens and US$ 10 per million output tokens, without any cache discount. The scoring runs make no model call.

## Runs

Run folders are kept outside the repository (held-out set), under the CC-1370 benchmark output folder:

- Tuning official: `2026-12-04-1527-4a5dd0fba-originals-v2`; tuning classified: `2026-12-04-1534-4a5dd0fba-originals-v2`.
- Held-out official: `2026-12-04-1549-4a5dd0fba-ghgi-heldout-baseline`; held-out classified: `2026-12-04-1559-4a5dd0fba-ghgi-heldout-baseline`.
- Classified rows folders and audits: `app/reports/gpc-classify/tuning/` and `app/reports/gpc-classify/heldout/` (not committed).

How to reproduce: [`app/scripts/gpc-classify/README.md`](../../app/scripts/gpc-classify/README.md).
