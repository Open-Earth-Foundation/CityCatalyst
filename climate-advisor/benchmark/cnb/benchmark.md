# CNB golden-set benchmark

This is the developer guide for the Concept Note Builder benchmark: how to run
it, compare runs and approve a baseline. The benchmark runs three Markdown
fixture documents (Harbor Point, Kraków, Richfield) through the real production
pipeline in four stages — extraction, chapter writing, verification, editing —
and an LLM judge scores each stage against the golden expectations. Production
code never imports anything from here, and the service's Docker image does not
include it.

Nothing runs the benchmark automatically, and there is no CI job: a developer
runs it by hand, because every run spends provider usage.

## Run it

From `climate-advisor/`, with `OPENROUTER_API_KEY` in `climate-advisor/.env`:

```bash
uv sync --locked
uv run python -m benchmark.cnb.scripts.evaluate --label my-change
```

A full run calls the configured producer and judge models. Expect about $8–10
and 45–60 minutes one fixture at a time, or about 20 minutes with `--parallel`,
which runs the three fixtures at once. For reference, the 2026-11-10 baseline
cost $8.23, and its stages took 46 minutes in total before the clean-draft
verification control was added. `--fixture <id>` and `--stage <name>`
(repeatable) select part of the corpus.
The run is saved in `output/cnb_golden_set/runs/<run-id>/` (git-ignored) and
compared with the approved baseline in `baseline.json`.

Each run records everything except the models' own output, so two runs with
the same recorded inputs differ only by LLM variation: git commit (plus a diff
hash when the tree is dirty), hashes of every configured prompt, the full LLM
configuration (`llm_config.json`), the `uv.lock` hash, the fixtures and the
judge policy.

Every run claims its own folder and refuses an existing one. Reports checkpoint
after each completed stage, so setup errors, timeouts and stage failures keep a
partial report. `delivery.json` separates execution, ground-truth approval,
baseline compatibility and publication. Missing judgments never count as
resolved failures, and missing usage is not proof of zero spend.

Exit codes answer "did my change make things worse than the baseline?":

- `0`: outcome `improved` or `unchanged`.
- `1`: a confirmed regression (outcome `regressed` or `mixed`).
- `2`: the run ID already exists.
- `3`: outcome `unconfirmed` (items changed, but one comparison cannot tell the
  change from model variation: rerun, or add baseline repeats), or the
  evaluation, ground-truth approval, baseline comparison or publication is
  unavailable. `unconfirmed` is not a failure; read the listed items.

The absolute gates (thresholds, single failures) are still reported per stage,
but they are not the exit code: the approved baseline itself fails some of them.
A failed `--mlflow` upload is logged and recorded in `delivery.json`; retry it
with `mlflow_log log`.

## Compare two runs

```bash
uv run python -m benchmark.cnb.scripts.compare --baseline-run benchmark/cnb/results/runs/<run-a> --candidate-run output/cnb_golden_set/runs/<run-b>
```

Any two run folders work, including one restored from MLflow. Add
`--baseline-repeat <run>` (repeatable) for other runs of run A's configuration;
items whose verdicts differ between them are flaky and do not count. The command writes
`output/cnb_compare/<run-a>__<run-b>/` with `comparison.md`, `comparison.json`
and `index.html`, which opens on the A → B comparison. It uses the same exit codes
as `evaluate`. Changes appear only when both runs used the same fixtures, golden
expectations and judge policy. Otherwise the runs are shown side by side with
the reason, and the command exits `3`.

### Deciding better or worse

The first line of `comparison.md`, the viewer's **Baseline review**, and the
MLflow tag `comparison_outcome` give one outcome: `improved`, `regressed`,
`mixed`, `unconfirmed`, `unchanged` or `unavailable`.

**Items decide; metrics are context.** Every expected fact, topic, gap,
chapter, seeded defect, edit case and extraction evidence row has a stable
golden ID. Failures the judge or the integrity checks observed are items too:
claim-support and self-containment failures (grouped by source location and
receiving chapter), cited contradictions (by their output locations), raised
gaps the judge did not accept, verification false alarms (counted per chapter),
clean-draft false alarms and integrity failures. An item **regressed** when its
verdict got worse (for example `covered` → `missing`) and **improved** when it
got better. The judge's wording never counts as a change. The rates are
computed from the same verdicts, so letting them vote would count each change
twice: metric deltas are shown with `better`, `worse`, `within_noise` or
`same`, but they do not vote. Pure counts (`false_alarms`, `duplicate_findings`,
`unsupported_changes`, `collateral_edits` and the like) have no direction at
all. A rate whose denominator is zero in some run, or that exists in only one
run, is `not_applicable`; for example `clean_false_alarm_rate` is 0.00 when
the validator raised nothing on the clean draft.

**The rule.** Count R regressed and I improved units over the whole scope, and
again per stage. A unit is one item, except where one judgment or check yields
several items that move together: the claim items of one output location
(context, verdict, supplied verdict), the numbered false alarms of one chapter,
the clean-draft false alarms, the contradictions citing one set of locations,
and repeats of one integrity failure each form one unit, scored by the net
direction of its items. Under "same quality" a changed unit is as likely to
move down as up, so an exact two-sided sign test (binomial, p = 0.5) gives a
p-value for each count. The pooled test and each stage with changes form one family,
corrected with Holm at alpha = 0.05 (`ALPHA` in `golden_set/baseline.py`); a
stage that holds every change repeats the pooled test and is not counted twice.

- `regressed`: R > I with adjusted p < 0.05 overall or in some stage, or a new
  integrity failure (a deterministic check such as a non-verbatim quote, an empty
  chapter or an edit outside the request) that the baseline and every repeat
  lacked, in a stage whose number of integrity failures rose above every
  baseline run. The checks are deterministic, but what they check is model
  output, so a rerun can produce one; they are rare (none in the 2026-10-14,
  2026-11-10 and 2026-11-17 baselines) and are treated as decisive by policy. A
  failure that only moved (for example the same invalid locator on another page)
  does not raise the count and goes through the sign test like any other item.
- `improved`: I > R with adjusted p < 0.05, and nothing regressed.
- `mixed`: both confirmed, for example in different stages.
- `unconfirmed`: items changed, but nothing is confirmed. It means "one run
  cannot tell this from model variation", not "nothing changed". The items are
  listed; rerun, or add baseline repeats, before drawing a conclusion.
- `unchanged`: no countable item changed.
- `unavailable`: no valid comparison (incompatible runs, a missing judgment,
  an incomplete run, a stage absent from the baseline).

`comparison.md` and `comparison.json` (`sign_test`) record R, I, the p-value and
the adjusted p-value overall and per stage.

**What is excluded.** With baseline repeats (independent runs with the same
producer revision, model and prompt settings, dependency lock, fixtures and
stages), an item whose verdict differs between the baseline runs is `flaky` and
does not count, whatever the candidate did. If the candidate's verdict lies
outside every baseline run's verdict, the item is listed as "outside the
baseline runs' range" and makes the outcome at least `unconfirmed`. A baseline
without repeats (`"repeats": []`) reports "noise not measured". The baseline in
`baseline.json` (2026-11-17) has none, and it predates the current fixtures, so
a comparison against it is `unavailable` until a new baseline is approved. A
judge-reported failure counts only
where both runs' judges looked: if one run's judgment has no claim for that
output location (or no judgment for that edit case), the change is listed as
not judged and does not count. Otherwise a judge that skipped a unit would turn
the missing failure into an improvement. Because `report.json` does not list the
units a producer emitted, a failure at an output location the other run never
produced is also listed as not judged. Not-judged changes make the outcome at
least `unconfirmed`. Clean-draft false alarms count only when every compared
run measured the clean draft; otherwise they are listed as not judged. The
comparison takes one candidate run; several candidate
runs are not supported yet.

**Limits.** The test needs several units moving the same way. Minimum net change
(R − I) for a confirmed result, by number of changed units n, with one test,
three tests and five tests in the family:

| Changed units n | 1 test | 3 tests | 5 tests |
| ---: | ---: | ---: | ---: |
| 5 or fewer | never | never | never |
| 6 | 6 | never | never |
| 8 | 8 | 8 | 8 |
| 10 | 8 | 10 | 10 |
| 20 | 10 | 12 | 14 |
| 40 | 14 | 16 | 18 |
| 76 | 20 | 22 | 24 |

So a real regression of one or two items (one fact is about 9–10 points of a
fixture's `fact_evidence_retained`) cannot be confirmed from a single pair of
runs. It shows as `unconfirmed` with the items listed, and a reviewer decides
whether to look closer or rerun. The sign test assumes units are independent.
Grouping the items one judgment yields removes the known couplings, but other
correlation (for example one producer change shifting several facts in the
same chapter) still makes p-values somewhat too small, so a borderline
confirmation deserves a look at the items. Repeats do not make a small change
confirmable; they remove items known to flip, so the remaining changes are more
trustworthy. For scale: three runs of the same code (revision 052553950, PR
#3430) retained Kraków facts 9, 10 and 9 of 10 and Richfield 11, 9 and 9 of 11,
and all three pairwise comparisons were `mixed` under the old any-change rule.

### Reading extraction scores

The headline is `fact_evidence_retained`: did extraction keep the fact at all?
Routing it to the right chapter is a second, diagnostic question. Chapter
writing also receives the full source text, so a misrouted fact can still reach
the draft. `required_fact_coverage` is the judge's share of mandatory
chapter-fact pairs fully covered in their receiving chapter. Python adds
judge-free metrics from whether all passages in any one sufficient evidence group survive
verbatim at allowed source locations. Evidence from different groups cannot be combined. They change only when the producer's output
changes:

- `fact_evidence_retained`: share of facts with a mandatory pair whose evidence
  was kept anywhere (any chapter or the document-level quotations). Each fact
  counts once, however many chapters need it.
- `pair_evidence_in_chapter`: share of mandatory pairs whose evidence is in the
  receiving chapter.
- `pairs_misrouted`: pairs whose evidence was kept, but not in that chapter.
  This is a routing problem.
- `pairs_not_extracted`: pairs whose evidence was not kept anywhere. This is an
  extraction loss.

The per-pair status is in `details.evidence_retention` of `report.json`. A fact
paraphrased from a different passage than its golden evidence shows as not
extracted here, while the judge may still accept it.

### What the other stages score

- **Claims** (extraction and chapter writing): each output unit gets one verdict,
  its worst claim. `claim_support_rate` is the share of fully supported units,
  so the way the judge splits text into claims does not move the score.
- **Chapter writing**: `chapters_satisfied_rate` is the share of required chapters
  the judge marks satisfied. Transfer is traced per linked fact and receiving chapter. Its draft verdict covers the allowed chapters together.
  Every claim must carry a verdict against the drafter's own input.
- **Verification**: the gate is `min_defect_recall`; a single missed defect shows
  as a regressed item, not as an automatic failure. `false_alarm_rate` counts
  distinct issues, so repeating a finding cannot dilute it, and
  `duplicate_findings` is reported separately. The validator also runs on the
  clean reference draft as a control (`clean_false_alarm_rate`). The judge sees
  the template the validator checks against. A detected defect must cite a
  finding.
- **Editing** checks the requested `length_ratio` on each resized chapter. The
  judge sees earlier chat messages so it can verify values the user supplied.
  Harbor Point also tests four suggested-answer cards about street trees,
  project summary openings, monitoring indicators and timeline format. The
  timeline selection adds a follow-up, for up to five chat turns. A separate
  click on option B exercises the edit planner. Python checks the exact
  replacement, its user quote and the target paragraph. The same editing judge
  scores all cases. Card requirements count toward `case_pass_rate`. Only edits
  contribute to `expected_change_rate`.

Run the editing and viewer tests offline from `climate-advisor/`.

```bash
uv run pytest service/tests/test_cnb_benchmark_*.py -q
node --test benchmark/cnb/tests/viewer.test.cjs
```

For a live editing run after approval for provider usage, use
`uv run python -m benchmark.cnb.scripts.evaluate --fixture harbor-point-heat-resilience --stage editing --label harbor-editing`.

## Store runs in MLflow (draft)

Add `--mlflow` to `evaluate` to upload the finished run to the
[`Clima-CNB-Benchmark`](https://mlflow-dev.openearth.dev/#/experiments/11)
experiment, separate from the service's `Clima` traces, or upload an existing
folder:

```bash
uv run python -m benchmark.cnb.scripts.mlflow_log log output/cnb_golden_set/runs/<run-id>
```

`MLFLOW_TRACKING_URI`, `MLFLOW_TRACKING_USERNAME` and `MLFLOW_TRACKING_PASSWORD`
come from the environment or `climate-advisor/.env`; existing environment values
take precedence.

The run description shows each fixture's quality checks with plain-language
percentages. **Passed** means every requested check passed, **Issues found**
means at least one check failed, and **Unavailable** means a requested stage
lacked a valid judgment. Fixture runs also expose this result as `fixture_result`.

To compare runs, select two parent runs in the experiment and click **Compare**:

- `mean.<stage>.<metric>` is the average rate across fixtures, and
  `<fixture>.<stage>.<metric>` is each fixture's score, next to the provenance
  params, cost and time.
- The tags `baseline_run_id`, `comparison_outcome` and `quality_regression`
  record the comparison against the approved baseline. `quality_regression` is
  `true` only for a confirmed `regressed` or `mixed`; `unconfirmed` records
  `false`.
- Check that the `corpus_fingerprint` and `evaluator_fingerprint` params match
  before reading a difference.

Expand a parent to reach its `<run-id>/<fixture>` child runs. Each carries the
same provenance params, that fixture's stage scores and its own status tags. The
complete run folder is the parent's artifact, with a SHA-256 manifest. Restore
it, checksum-verified, for `compare`, the viewer or `propose_baseline`:

```bash
uv run python -m benchmark.cnb.scripts.mlflow_log download <mlflow-run-id> --results-dir output/cnb-restored
```

The approved baseline still lives in git (`baseline.json` and `results/runs/`);
an MLflow tag never approves anything.

## Open the viewer

The viewer is a static site generated from saved runs; it is not committed:

```bash
uv run python -m benchmark.cnb.scripts.publish --results-dir benchmark/cnb/results
start benchmark/cnb/results/index.html
```

Use `open` on macOS or `xdg-open` on Linux. Every evaluation also refreshes
`output/cnb_golden_set/index.html` and writes a self-contained
`review-bundle.zip` into its run folder.

Pages:

- **Overview** — pass/fail per document and stage for the selected run.
- **1 · Extraction … 4 · Editing** — every judge verdict with the quoted evidence.
- **Harbor Point / Kraków / Richfield** — one document: golden expectations,
  each stage's output, the reference draft and the source with its golden facts.
- **Compare runs** — run A against run B: what changed (code, prompts, LLM
  config, dependencies, models, fixtures), stage results, time and cost, and
  changed verdicts, plus the history of all runs.

## Approve a baseline

When a run should become the reference for later runs:

```bash
uv run python -m benchmark.cnb.scripts.propose_baseline --run output/cnb_golden_set/runs/<run-id> --reviewer "Your Name" --reference <approval-PR-URL>
```

It copies the run's durable files (report, outputs, `llm_config.json`,
`viewer.js`; not its comparison or review bundle) into `results/runs/<run-id>/`,
writes `baseline.json` with the report and artifact hashes, the fingerprints and
the reviewer, and checks them with the evaluator's own baseline loader before
writing anything. Add `--repeat <run>` for each extra run of the same commit,
run with `evaluate --label baseline-repeat`. Items that flip between the baseline
and its repeats are then excluded from the decision, and metric changes inside
the runs' spread show as `within_noise`. Commit each repeat beside the baseline. Commit everything in a
PR; that review is the approval. A JSON field does not prove a review happened.

The loader accepts a baseline only when the saved run matches its report and
artifact hashes, the run completed with every requested fixture and stage, every
fixture's ground truth is approved, every stage has a valid judgment, the viewer
snapshot exists and the approval date is not in the future. Known quality
failures are allowed in a baseline; an incomplete run is not. The scoped
`.gitattributes` rule keeps saved runs byte-identical on Windows and Linux.

Two runs are comparable when they share two fingerprints: the **corpus** (every
fixture's golden expectations, source, drafting input and reference draft, but
not its approval record) and the **judge policy** (judge model, all four judge
prompts, the scoring, judge-call and workspace code in `golden_set/`, and the
judge's output schemas). Changing production code, prompts or models never
breaks comparability; that is what the benchmark measures. A run of selected
fixtures or stages is compared on that scope only.

A change that only affects scoring does not need a new paid run. This covers
metrics, gates and citation checks.

```bash
uv run python -m benchmark.cnb.scripts.rescore --run benchmark/cnb/results/runs/<run-id>
```

It re-scores every stage from the saved judge inputs and judgments, and writes
the copy to `output/cnb_golden_set/rescored/<run-id>/`. To re-approve the copy,
replace the committed run folder and run `propose_baseline` on the copy, once
for the baseline and once per repeat. `rescore` refuses when the judge model,
the judge prompts or the fixtures changed, or when the current code would build
a different judge input. Those changes need a new run.

## Judge calibration

```bash
uv run python -m benchmark.cnb.scripts.calibrate
```

Scores the judge against human-labelled candidates; see
[calibration/README.md](calibration/README.md). The 28 proposed cases cover only the
extraction judge. The chapter, gap, defect and edit judgments have no
calibration yet.

## What is here

| Path | Contents |
| --- | --- |
| `fixtures/` | The three documents with golden expectations, drafting inputs and reference drafts. [`fixtures/README.md`](fixtures/README.md) explains the format, gates and approval. |
| `prompts/` | The four judge prompts, one per stage, with few-shot examples. |
| `golden_set/` | Stage execution and scoring (below). |
| `scripts/` | `evaluate`, `compare`, `rescore`, `propose_baseline`, `publish`, `mlflow_log`, `calibrate`. |
| `viewer/` | The static site source: `index.html` and `app.js`. |
| `results/` | Committed runs; the approved baseline lives here. |
| `calibration/` | Human-labelled judge calibration cases. |
| `baseline.json` | The reviewed baseline manifest. |

| `golden_set/` file | What it does |
| --- | --- |
| `models.py` | Fixture, judge and report contracts, including chapter requirements and approval. |
| `core.py` | Loads and checks fixtures; stage 1 (extraction) judge input and scoring. |
| `chapters.py` | Stage 2: production drafter and support check per chapter, then scoring. |
| `verification.py` | Stage 3: seeds defects in the reference draft, runs the production validator, then scores. |
| `editing.py` | Stage 4 runs and scores edit requests, clarifications and suggested answers. |
| `chat_options.py` | Runs the CNB chat prompt, question tool and reply handling against frozen evidence. |
| `workspace.py` | The in-memory workspace the pipeline normally reads from the database. |
| `judge.py` | Calls the judge model with a stage's judge prompt. |
| `baseline.py` | Baseline validation, run compatibility and comparison summaries. |
| `viewer.py` | Run snapshots, the run index and review sites. |
| `calibration.py` | Blinds human labels and scores judge agreement. |
| `../../utils/usage.py` | OpenRouter usage and cost attribution; unavailable cost stays explicit. |

The judge model (`models.cnb_golden_set_judge`) and the judge prompt paths are
configured in `climate-advisor/llm_config.yaml`.
