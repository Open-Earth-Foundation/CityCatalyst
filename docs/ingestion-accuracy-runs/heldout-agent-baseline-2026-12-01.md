# Agent baseline on the held-out GHGI PDF set (CC-1370)

Date: 2026-12-01. Ticket: [CC-1370](https://linear.app/openearth/issue/CC-1370).

We ran Mirco's agentic PDF extraction pipeline, unchanged, on 9 held-out GHGI PDFs (C-027 to C-036, without C-032), 3 attempts each. We scored the result with the repository's PDF benchmark. The rows went through approve, the import step that writes the reviewed rows into the inventory, as the app's review step does.

## Result in three lines

- **Recall:** 53% over all 9 cases. Two of the nine cases score 0 without any row being compared with the key:
  - C-034 Worcester: the pipeline's service refused the upload with HTTP 422 because the PDF is encrypted. All 3 attempts were refused. No job was created and nothing was charged.
  - C-028 Long Beach: all 3 attempts ended `needs_review`. Rows of GPC reference II.3 disagree on whether they count in the total (3 counted, 2 left out). Since CC-1311 the benchmark, like the app, does not decide for such rows, so nothing was imported or scored. For C-028 the scores cannot tell whether the pipeline's rows were right or wrong.

  On the 7 fully held-out cases recall is 64%. On the 6 fully held-out cases the pipeline could process it is 75%. The like-for-like tuning figure is 86% (see [Comparison](#comparison)). Read it against 53% (all 9) and 64% (7 fully held-out), not against 75%: the 75% leaves out a failed case, and the tuning set had no failed case to leave out.
- **Precision:** 85% over all 9 cases, as the mean over the 7 cases that have scored attempts (C-028 and C-034 have none); 92% on the 7 (and the 6) fully held-out cases, 44% on C-031. On most cases what approve stored matches the key; the larger loss is key rows missing from what was stored.
- **Totals:** no case had its inventory total within tolerance in all three attempts (0 of the 7 cases that have a total to check). Per attempt, 1 of the 21 scored attempts had its total within tolerance (C-033, attempt 3). 10x attempts: 0 in all 9 cases, in the 7 fully held-out cases and in the 2 reported apart.

How the 64% and the 75% are computed (case means from `summary.json`, each with failed attempts counted as 0):

| Set | Cases | Arithmetic | Mean recall |
| --- | --- | --- | --- |
| All 9 | C-027 to C-036 without C-032 | (91 + 0 + 72 + 88 + 28 + 73 + 0 + 70 + 57) / 9 | 53% |
| 7 fully held-out | without C-028 and C-031 | (91 + 72 + 88 + 73 + 0 + 70 + 57) / 7 | 64% |
| 6 fully held-out, processed | also without C-034 | (91 + 72 + 88 + 73 + 70 + 57) / 6 | 75% (not comparable with the tuning 86%: it leaves out a failed case) |
| C-027 to C-031 (for the comparison below) | C-027, C-028, C-029, C-030, C-031 | (91 + 0 + 72 + 88 + 28) / 5 | 56% |

The means were computed from unrounded case values. Summing the rounded figures shown gives the same printed percentages.

### What the measures mean

Recall, precision and value accuracy are defined in `app/src/backend/ingestion-benchmark/score.ts` (`rowRecall`, `rowPrecision`, `valueAccuracy`).

- **Recall:** the share of the answer key's value rows that the import stored under the matching GPC reference (and scope, when the key gives one) with a value within tolerance. The figure used here is the one `summary.md` labels "Mean recall, row cases (failed attempts as 0)": the mean over cases with value rows to score, with no eligibility filter. The scripts README calls it the figure comparable with the 19 Nov tuning-set result.
- **A failed attempt counts 0.** An attempt that was refused, failed or held for review adds a recall of 0 to its case mean.
- **Benchmark headline recall:** n/a. The benchmark's own headline averages only cases it marks eligible (`textTables: true`). No held-out case is marked so (C-033 is `false`, the others are still unknown), so there are 0 eligible cases.
- **Precision:** the stored values are grouped by GPC reference and scope (values of one group added up). Precision is the share of those groups whose reference, scope and value (within tolerance) match a key row. It is a mean over scored attempts; attempts that failed have no precision.
- **Value accuracy:** of the key rows for which a value was stored under the right reference, the share whose value is within tolerance.
- **Total within tolerance:** the app's own inventory total (every stored value not left out of the total) is within the tolerance of the key's total. The tolerance rule comes from the CC-1123 benchmark contract. A case counts only when all its attempts are within tolerance.
- **10x attempt:** an attempt whose stored total is 10 times or more off the key's total, in either direction (`isTenX` with `GUARDRAIL_FACTOR` 10 in `app/src/backend/ingestion-benchmark/metrics.ts`; `docs/PdfBenchmark.md` counts "attempts 10x or more off the expected total").
- **Parent-refs variant recall:** the same recall, but parent rows that approve dropped are added back (`docs/PdfBenchmark.md`, "Score variant"). Read it as an upper bound, not as a result.

## Comparison

The figures come from different case sets, scorer versions or scorers. None of the other rows is scored exactly like this run; the closest is the tuning set with scorer 3 and the post-CC-1311 approve.

| Run | Cases | Mean recall | Precision | Totals within tolerance | Source and limits |
| --- | --- | --- | --- | --- | --- |
| This run, all | 9 held-out | 53% (variant 53%) | 85% (mean over the 7 cases with scored attempts) | 0 of 7 cases | `summary.md` |
| This run, fully held-out | 7 (without C-028, C-031) | 64% (variant 64%) | 92% | 0 of 6 cases | `summary.md` |
| This run, fully held-out and processed | 6 (also without C-034) | 75% | 92% | 0 of 6 cases | computed from `summary.json`; leaves out a failed case, so not comparable with the tuning 86% |
| This run, not fully held out | C-028, C-031 | 14% (variant 17%) | 44% | 0 of 1 case | `summary.md`; reported apart |
| This run, C-027 to C-031 only | 5 held-out | 56% | 80% | 0 of 4 cases | computed from `summary.json`; for the built-in and Mirco rows below |
| Tuning set, same scorer (3) and post-CC-1311 approve | C-015 to C-021, 3 attempts | 86%. This is the benchmark's recall figure for cases not yet marked as having text tables, which is every tuning case. It equals this report's row-case mean there because no tuning attempt failed. | 98% | 3 of 7 (C-015, C-018, C-020) | recall and precision: [`subsector-scoring-rescore-2026-11-23.md`](./subsector-scoring-rescore-2026-11-23.md); totals: [`cc-1311-rescore-2026-11-20.md`](./cc-1311-rescore-2026-11-20.md) (unchanged by scorer 3). Read against 53% and 64%, not 75%. |
| Tuning set, 19 Nov study (before CC-1311) | C-015 to C-021, 3 attempts | 68% (variant 86%) | 97% | 2 of 7 (C-015, C-018) | [`external-pipelines-2026-11-19.md`](./external-pipelines-2026-11-19.md); older approve and scorer |
| Built-in pipeline (now paused) | C-027 to C-031 | 51% | not stated | not stated | 12 Nov run, figure from Product's notes; the run report is in the repository history, not in this INDEX. Scored before CC-1311 and before scorer 3. Whether it counts failed attempts as 0 is not stated. C-028 is 0 in this run because of a review hold that did not exist on 12 Nov. So the 56% row is a rough reference, not a like-for-like comparison. |
| Mirco's own measurement | C-027 to C-031 | 62% (86% on his tuning round) | not stated | not stated | Mirco's own scorer; not comparable row by row |

Limits of the tuning comparison:

- The tuning envelopes are Mirco's earlier "round 2" output, re-scored. The 19 Nov report notes that they were made with case-specific guidance (`case_context`) whose content was not confirmed. This run sent one generic guidance sentence per case.
- The scorer 3 figures are a local re-score of stored values. The 23 Nov report lists as "Not done" the confirmation run through approve (`--pipeline precomputed --rows-dir`).
- This run's approve holds rows of one reference that disagree on the total for review (`needs_review`, C-028). The documents do not say whether that hold existed in the 20 Nov re-score; no `needs_review` attempt is reported there.
- The tuning set is the set the pipeline was developed on. A drop from tuning to held-out is expected in general; these numbers do not say how much of the drop comes from that.

## Per case

Recall, precision and value accuracy are case means over 3 attempts. Cost and time are the mean per attempt (from the ledger).

| Case | City (from `cases.json`) | Pages | Attempts | Recall (failed as 0) | Precision | Value accuracy | Total within tolerance (all attempts) | Variant recall | Attempt recall range | Cost per attempt | Time per attempt |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| C-027 | Chicago, USA, year 2019 (see note) | 20 | 3 scored | 91% | 91% | 91% | no | 91% | 91% to 91% | US$ 0.38 | 5.9 min |
| C-028 | Long Beach | 41 | 3 `needs_review` | 0% | n/a | n/a | n/a | 0% | 0% to 0% | US$ 0.74 | 9.8 min |
| C-029 | Chicago, year 2017 | 50 | 3 scored | 72% | 93% | 100% | no | 72% | 68% to 79% | US$ 0.66 | 8.8 min |
| C-030 | Porto Alegre | 110 | 3 scored | 88% | 92% | 92% | no | 88% | 85% to 89% | US$ 0.85 | 9.5 min |
| C-031 | Dunedin | 52 | 3 scored | 28% | 44% | 46% | no | 33% | 17% to 50% | US$ 0.71 | 8.7 min |
| C-033 | Aspen | 8 | 3 scored | 73% | 90% | 80% | no (1 of 3 attempts within) | 70% | 73% to 73% | US$ 0.37 | 5.7 min |
| C-034 | Worcester | unknown | 3 refused (HTTP 422) | 0% | n/a | n/a | n/a | 0% | 0% to 0% | not shown | not shown |
| C-035 | Montevideo | 43 | 3 scored | 70% | 88% | 88% | no | 70% | 70% to 70% | US$ 0.55 | 7.4 min |
| C-036 | Columbus | 34 | 3 scored | 57% | 100% | 100% | no | 57% | 57% to 57% | US$ 0.45 | 5.3 min |

Notes:

- C-027: file `Chicago 2022 (City of Chicago column of the CMAP regional inventory).pdf`. The file name says 2022; `cases.json` year is 2019; the year sent to the pipeline is the `cases.json` year. To confirm with Product (see [Limits](#limits)).
- C-028 and C-031 are "not fully held out" (`cases.json` notes) and are reported apart.
- C-033 to C-036 are the four "round 4" cases added in this branch. Their keys were verified by Stefania.
- C-033 Aspen: the values are printed only in chart images (`cases.json` notes). Its variant recall (70%) is below its standard recall (73%) because one attempt scores lower under the variant.
- C-036 Columbus: the key has the total and sector rows only (`cases.json` notes). Its precision is 100%; its recall is 57%.
- C-034 Worcester: the page count is unknown because pdf-lib cannot read the encrypted PDF (`pages: null` in `run.json`). Its cost was 0. Its time is not shown: the ledger time of its first attempt includes the stop and the resume of the run.

## Failed attempts

Six of the 27 attempts failed. Each counts 0.

| Case | Attempts | Failure mode | What happened |
| --- | --- | --- | --- |
| C-034 Worcester | 1, 2, 3 | `setup_error` in the scorer; `rejected_422` in the ledger | The pipeline's service refused the upload with HTTP 422 ("Provide a readable, unencrypted PDF with at least one page."). The PDF is encrypted. No job was created and nothing was charged. The scorer finds no result file, calls it `setup_error` and marks the run "incomplete". In this report it is a pipeline failure: the pipeline's service refuses this PDF as published. |
| C-028 Long Beach | 1, 2, 3 | `needs_review` | The pipeline returned rows, but rows of GPC reference II.3 disagree on whether they count in the total (3 counted, 2 left out). Since CC-1311 the benchmark, like the app, does not decide for such rows, so nothing was imported or scored. The hold is triggered by the pipeline's own output; whether that output is right cannot be told from the counts. These attempts were paid (US$ 2.23 for the three). |

## Main loss categories

From counts only. No row was read.

1. **Failed attempts: 2 cases, 6 attempts.** One refused upload (C-034) and one review hold (C-028), described above. Recall is 75% on the 6 processed fully held-out cases. Adding C-034 (0) gives 64%. Adding the two cases not fully held out (C-028 at 0, C-031 at 28%) gives 53%.
2. **Totals: 0 cases within tolerance.** 1 of 21 scored attempts had its total within tolerance. No scored attempt had a total 10 times off (10x attempts: 0). So the totals outside tolerance are not explained by an error of 10 times or more on the whole total, such as tonnes read as kilotonnes; what does explain them is not known from the scores. Finding it would mean reading the held-out rows, which this run does not do.
3. **Recall against precision.** Precision is 92% on the 6 processed fully held-out cases, recall 75%. In their 18 scored attempts, 56 key rows were missing from what was stored and 18 stored values matched no key row. No distractor value (a number in the PDF that is not part of the inventory) was stored in any scored attempt. So the gap is mostly key rows missing from what was stored, not wrong values among what was stored. A missing key row can be one the pipeline never returned or one it returned that approve then dropped (item 4).
4. **Rows approve dropped, by issue code: 137 over the 21 scored attempts.** These are rows the pipeline returned that approve did not store. A dropped row is not always a key row: whether it would have matched the key is not known from the scores.

| Issue code | Rows dropped (21 scored attempts) | Of which in the 6 processed fully held-out cases | What it means |
| --- | --- | --- | --- |
| `gpc-reference-unresolved` | 86 | 56 | The row came without a GPC reference, so the import cannot place it in a GPC category. Source: `app/src/backend/ECRFImportService.ts` (a row with no GPC reference whose labels do not resolve to one; pipeline rows carry no sector or subsector labels, `app/src/backend/ingestion-benchmark/pipelines/map-envelope.ts`) and the app message "The sector and subsector don't match any GPC category." (`import-row-issue-gpc-reference-unresolved`). |
| `no-value-or-notation-key` | 40 | 39 | The row has neither a value nor a notation key, so there is nothing to store. Source: `docs/PdfBenchmark.md`, "How rows are mapped". |
| `gpc-parent-gap` | 7 | 0 | A subsector row with no scope came together with its child rows, and the children's sum differs from it by more than the larger of 1% and 1 t. Approve drops the subsector row in favour of the child rows. Source: `docs/PdfBenchmark.md`, "How rows are mapped". |
| `gpc-parent-superseded` | 4 | 4 | A subsector row with no scope came together with its child rows, which add up to it. Approve drops the subsector row in favour of the child rows. Source: same. |
| Total | 137 | 99 | |

Per case, summed over the scored attempts:

| Case | `gpc-reference-unresolved` | `no-value-or-notation-key` | `gpc-parent-gap` | `gpc-parent-superseded` | Total |
| --- | --- | --- | --- | --- | --- |
| C-027 | 3 | 6 | 0 | 0 | 9 |
| C-029 | 8 | 16 | 0 | 1 | 25 |
| C-030 | 24 | 0 | 0 | 3 | 27 |
| C-031 | 30 | 1 | 7 | 0 | 38 |
| C-033 | 0 | 4 | 0 | 0 | 4 |
| C-035 | 12 | 13 | 0 | 0 | 25 |
| C-036 | 9 | 0 | 0 | 0 | 9 |
| Total | 86 | 40 | 7 | 4 | 137 |

C-028 is not in these tables. The summary also records issue codes for its 3 attempts, which were held before approve: 67 in all (19 `gpc-reference-unresolved`, 9 `no-value-or-notation-key`, 39 `gpc-parent-gap`). They are not rows approve dropped, and how they are counted is not documented.

5. **Variant against standard score.** Here the parent-refs variant recall equals the standard recall: 53% against 53% (all 9 cases). On the tuning set before CC-1311 it was 86% against 68%.

Pointers for setting the target (each tied to a number above; none is a recommendation):

- The like-for-like reference is the tuning set's 86% (scorer 3, post-CC-1311 approve). Against it, this run gives 53% on all 9 cases and 64% on the 7 fully held-out cases.
- On the 6 fully held-out cases the pipeline could process, recall is 75% (not to be compared with 86%, since it leaves out a failed case). Two of them are close to or above 90% (C-027 91%, C-030 88%); four are between 57% and 73%. Within the processed cases, the gap to 80-90% sits in those four.
- Precision is 92% on the same 6 cases. Over all 9 it is 85%, the mean over the 7 cases that have scored attempts. A recall target is mostly a target on key rows missing from what was stored (56 missing against 18 unmatched stored values over 18 attempts).
- Approve dropped 137 returned rows over the 21 scored attempts, 86 of them without a GPC reference. Whether those rows would match key rows is not known from the scores.
- Totals are much further from an 80-90% level than recall: 0 of 6 cases and 1 of 18 scored attempts within tolerance on the processed fully held-out cases. None was 10 times off (10x attempts: 0), so an error of 10 times or more on the whole total does not explain them; the cause is not known from the scores.

## Versions

| Item | Value |
| --- | --- |
| Branch | `david/cc-1370-measure-the-agentic-ghgi-extraction-on-the`, scored at `be7454e91` |
| Base | `develop` at `68619c154`, which includes the CC-1311 approve changes (PR #3453: unsplit subsector values are kept, rows marked excluded do not count in the total, mixed rows are held for review) |
| Pipeline | Mirco's `pdf-extraction` at `dc595f6b93e5f2900c8b92516bd7df17610801b8` (branch `mr/pdf-taxonomy-extraction`, PR #3463, not merged), used unchanged |
| Harness | `app/scripts/ghgi-agentic-extraction/` at `c4bb2bd65` for the first 18 attempts and `be7454e91` for the resume. The change between them is only how a rejected upload is recorded; inputs and prompts did not change. |
| Model and settings | `gpt-6.1-sol`, reasoning effort `medium`, Mistral OCR off, automatic repair on with at most 3 repair rounds, client timeout 7200 s, up to 3 attempts in parallel (`run.json`). The project's working notes record the same settings for the round 2 tuning run; no document in this repository states them, so treat the match as reported, not verified here. |
| Inputs per case | Mirco's `ghgi.md` prompt and `ghgi.schema.json`, plus city, year and one generic guidance sentence. No case-specific hint and no user answers. For C-027 to C-031 the prompt is byte-identical to what Mirco's own benchmark runner sends (checked by a parity test against his catalogue, `app/tests/ghgi-agentic-extraction/inputs.jest.ts`). His catalogue does not contain C-033 to C-036: for those four the prompt is built by the same code and the same rule, and cannot be compared with his runner. |
| Schema sha256 | `d1fd422c050471dec18066ec886a5ec88745fdfbabae814c80673e7e9211b852` |
| Scorer | `SCORER_VERSION` 3 (`app/src/backend/ingestion-benchmark/score.ts`), run on 2026-12-01 20:52 UTC with `--pipeline precomputed --no-mlflow` |
| Answer keys | local file, sha256 `4f907d757583f4805f65bda041eca1c33ad008fac70cebe03971880dfde805dc`. Keys for C-033 to C-036 verified by Stefania (workbook `Answer_Keys_GHGI_PDF_HeldOut_C033-C036`). |

Per case prompt and PDF (sha256 from `run.json`):

| Case | Prompt (`inputs/user-prompt-<id>.md`) | PDF |
| --- | --- | --- |
| C-027 | `d3883281f0facb04d415b2a2ff7a859476ebdd104e9749b5b6b01e23f0c0f4e7` | `cfc9ce386089a3330c158db05b025477d5e51f93b816aa63b477130dd5015d5d` |
| C-028 | `50e29bf8592a1e6ba0b58c3a9f9da828c08cb02cb3913026a131dfbf78d3648c` | `0cf866c97c0bcf5ae3bee45245be89bbf5e29ba19d2471a68f83050fa7fb37d3` |
| C-029 | `e27d486bb370fea949e960e770762b250c0833824d5913f93ef3463f322bee07` | `4df638b9cff3e1b491eadfc8f84ff7f56097b093eb0173dfd640b62814bcc966` |
| C-030 | `6fcd05b7f91e1a09a511c74674ddb60acb7adf632132dfe5b9c9f947fad0ace0` | `45e349f0e1e187e845e943243431dbf4834b918cad3b8b95b872f7b883fe1d7d` |
| C-031 | `e5dd40513b70a37817425f79c33eb2688a8a18c66fd97c1ddc30636b2c6730be` | `44c63836caa48e331a589fec49689589c27c96a722fef4d533e79a2e78d0f168` |
| C-033 | `2d3197252849f2ffd0722fe5103b11aa7e01c4daf70cb3040c2390829e396d85` | `0e9afa8e0acdec4c59ab5d5a57eef95bd17c285d769cd19ae886c573866fd368` |
| C-034 | `df7237981fe3f503a3df145792fcb8aef521f445f9e4a604a6140f6ac4aade0f` | `c4091593d9434718c599ed0aaadb03ee656da257cb79f927495d0b06bcf4dc8c` |
| C-035 | `b4b5d632998f6321c4c55158855e014ca0160d638ca5ea50d9ad5ac13cd6b797` | `da3c7917743fde56a56d37c6d628e5bd51b9c937225a802b35af380ae00bfec0` |
| C-036 | `4999baeef29d40023e919b0263f5f1d5fcb13d9409bb9d773e024cfe2878589b` | `ee34bfd3819d91227d378c0a9471e139c902301b558df0b3ed9a5ef2ce49dd07` |

## Cost

| Item | Value |
| --- | --- |
| Total | US$ 14.15 (ledger) |
| Per processed attempt | US$ 0.59 (US$ 14.15 / 24 attempts) |
| Time per processed attempt | 7.6 min (mean over the 24 attempts) |
| Estimate before the run | US$ 17.46 |
| Stop cap | US$ 25 |
| Tokens (24 of 27 attempts had usage) | input 45,047,002, of which cached 42,179,600 (94%); output 419,915 |
| Price | US$ 2.00 per 1M input tokens, US$ 0.10 per 1M cached input tokens, US$ 10.00 per 1M output tokens (OpenAI list price given by David Brigido on 2026-12-01; `app/benchmarks/pdf/prices.json`) |
| Not included | any session or container fee of the provider's agents API (unknown) |

The cost is computed from the token usage in each result. Check: 2,867,402 uncached input tokens x US$ 2.00 + 42,179,600 cached x US$ 0.10 + 419,915 output x US$ 10.00, per million = US$ 5.73 + US$ 4.22 + US$ 4.20 = US$ 14.15. The three C-034 attempts cost nothing (no job was created). Mean cost and time per case are in the [per case table](#per-case).

Timeline: the paid run started 2026-12-01 19:37 UTC. It stopped itself after 18 attempts, when the service refused the C-034 upload: at that time the harness treated the refusal as an uncertain submission. The harness was changed to record such an answer as a failed attempt and go on, and the run was resumed. The last attempt finished at 20:51 UTC. The run was scored at 20:52 UTC.

## Held-out statement

- No extracted row and no answer-key value of the held-out cases was inspected, by a person or by an agent. Score numbers were read only through `app/scripts/ghgi-agentic-extraction/summary.ts`, which picks score fields by name and carries no row or key content. The run's settings and hashes (`run.json`), ledger (`jobs.json`), manifest (`manifest.json`) and the benchmark's INDEX line were also read; they hold no extraction content.
- One exception: the scorer's console message for C-028 names the GPC reference involved (II.3) and the row counts (3 counted, 2 left out). That line was seen.
- No prompt, schema, rule or scorer was changed after the scores were seen.
- During the work one redaction gap was found and fixed before scoring: the published `results.json` used to carry per-attempt total factors from which an expected total could be computed (`app/src/backend/ingestion-benchmark/redact.ts`, this branch).

Local evidence, not in the repository: `rows/` (the pipeline's 24 result files, ledger, manifest, inputs, logs), `benchmark-run/` (the scored run folder) and the summary files. `manifest.json` sha256 `5a0a382217b6fb58bdc3e849d28bdab3e3ab5ac2cb9b057cee60b33df99154e5`; scored `results.json` sha256 `4c37fa49b9ae3d70d8d925f95843d72a9ca7a35dcf5f2de74fb27657b3d0dcf4`. They are not committed because the repository is public and these are held-out cases: a result file shows the extracted rows, and a correct attempt's stored total together with its "within tolerance" flag gives the key's total back. Nothing was logged to MLflow.

## How to reproduce

From `app/`, with the pipeline set up as in [`app/scripts/ghgi-agentic-extraction/README.md`](../../app/scripts/ghgi-agentic-extraction/README.md):

```bash
# No network call: cases, attempts, pages per PDF and a cost estimate.
npx tsx scripts/ghgi-agentic-extraction/run.ts --final-test --mirco-dir <pdf-extraction> \
  --out reports/ghgi-agentic-extraction/w0-final --dry-run

# Paid run.
npx tsx scripts/ghgi-agentic-extraction/run.ts --final-test --mirco-dir <pdf-extraction> \
  --out reports/ghgi-agentic-extraction/w0-final

# Score the rows folder (this run also used --no-mlflow).
npx tsx scripts/pdf-benchmark.ts --cases C-027,C-028,C-029,C-030,C-031,C-033,C-034,C-035,C-036 \
  --pipeline precomputed --rows-dir reports/ghgi-agentic-extraction/w0-final --no-mlflow

# Read the scores without opening the run folder.
npx tsx scripts/ghgi-agentic-extraction/summary.ts --results <run folder>/results.json \
  --ledger reports/ghgi-agentic-extraction/w0-final/jobs.json
```

The PDFs, the answer keys and the result files are not in the repository.

## Limits

- 3 attempts per case.
- One model and one setting (`gpt-6.1-sol`, reasoning `medium`, no Mistral OCR).
- A small set: 9 cases, of which 2 are not fully held out.
- One case (C-034) could not be processed at all.
- C-027: the file name says 2022, while `cases.json` (and so the year sent to the pipeline) says 2019. To confirm with Product.
- C-035: the answer key labels the case as the Montevideo department; `cases.json` and the input sent to the pipeline use the city name 'Montevideo'. To confirm with Product.
- C-034 was run as published. A separate, labelled run on a decrypted copy of the PDF would show what the pipeline extracts once it can open the file; it was not done.
- The pipeline ran without user answers. The comparison with and without user answers is CC-1371.
- The totals' tolerance rule comes from the CC-1123 benchmark contract.
- The cost leaves out any session or container fee of the provider's agents API, which is unknown.
