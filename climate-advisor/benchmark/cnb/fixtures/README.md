# CNB golden set

A single-pass, stage-by-stage evaluation of whether the Concept Note Builder
pipeline preserves meaning and supports its claims. Python checks the
production output's exact contracts; an LLM judge evaluates meaning and cites
the text behind every verdict. Runs are single-pass; judge accuracy is measured
separately by the [human-labelled calibration workflow](../calibration/README.md).

## Stages

| Stage | Production code exercised | Input | Question |
| --- | --- | --- | --- |
| `extraction` | source analysis and per-chapter quotations for the fixture template | original document | Does each receiving chapter retain every mandatory fact in context, and do topic labels convey the expected topics? |
| `chapter_writing` | chapter drafter, support check, gap sanitizing | this run's extraction + full source text (within the context window) + template + city context | Are facts transferred into the right chapters, are claims supported, are chapter requirements met, and is missing information flagged instead of invented? |
| `verification` | chapter validator (completeness + consistency + answered gaps) | reference draft with seeded defects | Does the validator find each seeded defect, and are its other findings genuine? |
| `editing` | edit planner, semantic review, plan validation, anchor replacement | reference draft + chat request | Does the edit do what was asked, keep what must survive, change only authorized content, and leave the document consistent? |

`all` (the default) runs every stage. `chapter_writing` always runs
`extraction` first and drafts from its output, so the report can tell where a
fact was lost (see *Transfer* below). `verification` and `editing` start from a
frozen, reviewed reference draft so they are isolated from drafting variance. A
failed extraction blocks chapter writing; it never blocks the reference-draft
stages.

## Fixtures

| Fixture | Source | Language | Application drafted |
| --- | --- | --- | --- |
| `harbor-point-heat-resilience` | Synthetic plan, native Markdown with heading/block anchors | en | Green Climate Fund SAP concept note (6 chapters) |
| `richfield-flood-risk` | Public August 2025 Barr Engineering report for Richfield, Minnesota; PDF-derived Markdown, 55 pages | en | Minnesota DNR Flood Hazard Mitigation application (8 chapters) |
| `krakow-flood-drainage-plan` | Kraków's Flood Mitigation and City Drainage Plan 2023-2035 (annex to resolution CXXIV/3390/23); PDF-derived Markdown, 30 pages | pl | Polish FEnIKS FENX.01.02 climate-adaptation application (7 chapters) |

Each directory has:

- `source.md`: the document exactly as CityCatalyst delivers it (Mistral OCR
  with page markers, header/footer, and table rules for PDFs). Its SHA-256,
  format, and page count are pinned and verified with the production artifact
  contract. Richfield's certifying engineer, licence number, and private email
  correspondents are redacted; the Kraków plan is an official document and
  contains no personal data.
- `golden.json`: expectations for every stage (see below).
- `drafting_input.json`: funder, opportunity, application template, and
  authoritative city context. Every template field is owned by at least one
  chapter's `required_fields`, as the production validator requires.
- `reference_draft.json`: a reviewed production draft (chapters, open gaps, and
  the reviewed extraction it was drafted from). Verification seeds defects into
  it; every edit case starts from it.

Expectations are semantic statements with stable IDs. They are **coverage
targets, not evidence**: the original source and authoritative context establish
truth. There are no keyword lists or reference answers. Statements may be in
English for a Polish source; the judge compares meaning across languages.

The Kraków edit uses a fictional 75% request for call FENX.01.02-IW.01-001/24.
The published cap is 77%. The source plan gives separate amounts for Table 1,
Tables 1 and 2 combined, and broader needs. These amounts have different scopes.
[Call conditions](https://www.gov.pl/web/nfosigw/fenx0102-iw01-00124-adaptacja-terenow-zurbanizowanych-do-zmian-klimatu) · [Adopted plan, section 7.2](https://www.bip.krakow.pl/_inc/rada/uchwaly/show_pdf.php?id=134027)

Richfield Table 5-7 reports an upper estimate greater than its stated +50% range.
The fixture preserves the printed amount and attributes the percentage to the table note.
[Barr report, Table 5-7](https://cms9files.revize.com/richfieldmn/Richfield_FloodRiskPrioritization.pdf)

### golden.json sections

- `approval`: review status, reviewer/date, and source/template/requirements
  fingerprints. Approved
  records require an actual human review date. Harbor Point awaits review
  after adding four suggested-answer cases and a clicked edit option.
  Kraków and Richfield were approved again on 2026-12-09, after
  facts were added on their previously unscored pages, two evidence locators
  were widened to every page where their passage occurs, and one table-row
  passage was trimmed of its pipes. Those edits changed their requirements
  fingerprint, so the 2026-11-19 approval no longer covered them. Historical
  approvals belong to the archived run.
- `extraction`: facts defined once (stable ID, statement, exact evidence with
  allowed page or heading locators, with optional alternative sufficient evidence groups), explicit `requirements` entries containing
  `chapter_ref` and `priority` (`mandatory` or `desirable`), topics and the topic
  threshold. One judge expectation is emitted for every `<fact_id>::<chapter_ref>`
  pair. All mandatory pairs must be fully covered; there is no fractional pass gate.
  In the two long documents, scored facts sit in every third of the usable
  pages (all of Richfield; Kraków pages 1-17, because pages 18-30 are
  row-by-row ditch and outfall registers and maps that no chapter needs), at
  least four on Kraków's annex tables (pages 13-27) and at least nine on
  Richfield's methods sections (pages 9-29). The facts after Kraków page 11 and
  on Richfield pages 9-29 are desirable, apart from Richfield's
  prioritization criteria, so an extractor that stops reading early loses
  judge-scored `desirable_fact_coverage`; it does not fail a mandatory pair or
  lower `pair_evidence_in_chapter`, which counts mandatory pairs only.
  Evidence passages have no table pipes at either end and allow every page
  where they occur. Do not use a standalone caption that a list of tables
  repeats: the locator may match the list first. Three existing Richfield
  passages still do (the Table 5-1, 5-5 and 5-7 captions, which the list of
  tables on page 4 repeats) until their evidence groups are rewritten.
  `service/tests/test_cnb_benchmark_golden_coverage.py` pins these rules and
  skips those three captions.
- `chapter_writing`: facts (origin `document`, `context_bundle`, or
  `application_context`; allowed chapters; optional `extraction_fact` link),
  expected gaps (information the application needs that no input supplies, with
  the chapters where it should be flagged), thresholds.
- `verification`: seeded defects. Each is one or more exact, unique text edits
  plus optional gap removals or additions, with the defect kind, a description,
  the chapters a correct finding should involve, and the validator categories
  that would count as a strict match.
- `editing`: cases with the instruction, optional focused chapter and recent
  messages, the expected outcome (`edit`, `clarification` or `question_card`),
  allowed chapters, expected changes and statements to preserve. Card cases
  use `expected_changes` for answer requirements and leave the draft intact.
  `pick_first_option` exercises a follow-up reply. An `option_selection` edit
  must apply the chosen wording verbatim to its target paragraph.

## Human approval and requirement consistency

The proposed requirement rows use the chapter-writing links and template descriptions. Human review covers placement and priority. `fixture_problems` keeps the two stages consistent: an
extraction pair is mandatory only when a required drafting fact links that fact
to that chapter, and a required document fact needs a link or a written drafting-only reason. A linked required fact needs its extraction fact
mandatory in one of its chapters. A fact is therefore mandatory only where a
correct application chapter would be wrong without it.

`ground_truth_fingerprints(loaded)` hashes the actual source Markdown, normalized
complete drafting input, reference draft, and normalized four-stage requirements. Changing the source,
template, reference draft, fact meaning/evidence, chapter assignment, or priority
invalidates prior approval. Pending or stale approvals prevent the fixture and
run from passing as approved, while individual stage metrics and raw judgments
remain inspectable. Source/candidate OCR differences do not replace reference
truth: fresh OCR is checked as candidate input against the pinned source evidence.
Calibration case approvals bind to these fingerprints too, so a fixture edit
also makes that fixture's cases in `calibration/cases.json` stale until they
are reviewed again.

Mandatory counts refer to **chapter-fact pairs**, not unique source facts.
`required_fact_coverage` reports the fully covered mandatory fraction, but every
mandatory pair must pass; `missing_mandatory_pairs` names each missing, partial,
or contradicted pair. Desirable coverage has separate counts and a denominator;
when there are no desirable pairs its report detail is null (not applicable)
and no numeric desirable-coverage metric is emitted. A desirable omission does
not fail the mandatory gate. Contradictions and unsupported claims still fail.
Historical viewer snapshots remain unchanged and carry their original policy.

## Python versus the judge

Python validates source digests, the production output's exact excerpt text
and locator types, chapter identity, marker/gap parity (the rule production
persistence enforces), that every seeded edit matches exactly once and keeps
parity, which validator findings are the fixed open-gap findings (excluded from
scoring), the edit outcome and which chapters changed, and that the judge
returned exactly one verdict per expectation, defect, model finding, edit case,
and change. Extraction fact citations must name exact retained text assigned
to the required receiving chapter. Global quotations, original-source-only
citations, topic labels, and another chapter cannot count for a pair. A missing
or repeated verdict or invalid pair citation withholds metrics and reports an
evaluation error, never a product failure.

The judge determines meaning. Python checks extraction fact citation identity,
chapter ownership, and exact text; it never substitutes term overlap or number
presence for semantic judgment. Other judge references remain review aids. Raw
judgments are saved even when invalid; the viewer can show a non-verbatim quote
as written. A missing or partly covered mandatory pair is a quality failure
when its judgment is valid.

The judge checks entity/quantity relationships, units, time, geographic scope,
negation, uncertainty, proposals versus commitments, and cost versus funding.
Newly derived totals, percentages, and conversions are unsupported under this
benchmark's source-preservation policy.

## Few-shot calibration examples

Every judge prompt contains an `<examples>` block of worked verdicts. Anchored
examples quote passages **extracted verbatim** from fixture documents and name
their source units. The offline `judge_example_problems(fixtures, prompts)` guard
checks exact source membership and parses both `<examples>` and `<example_output>`
JSON. It checks prose strings (excluding `unit`/`unit_id` locators) against all
fixtures' extraction evidence and fact
statements, drafting facts/gaps, seeded-defect find/replace text, and editing
expectations. After case-folding and collapsing punctuation/whitespace, a shared
substring of at least 40 characters, or containment of a whole golden evidence
or expectation text, is reported as overlap. This deterministic guard does not detect arbitrary
semantic paraphrases. Examples use unscored source passages, span all three
documents and both languages, and keep extraction quotations verbatim.

## Stage gates

| Stage | Gate (default) | Also fails the stage |
| --- | --- | --- |
| extraction | every mandatory chapter-fact pair fully covered in that chapter; topics >= 0.60 | contradicted fact; any claim not fully supported or not self-contained; non-exact production quotation or locator |
| chapter_writing | required facts fully covered in allowed chapters >= 0.70; required expected gaps flagged >= 0.75 | claim not supported by the original source or by the evidence supplied to its chapter; invented value instead of a gap; raised gap answerable from inputs, answered in another chapter, or unclear; required chapter not satisfied; contradiction; marker/gap mismatch |
| verification | seeded defects detected >= 0.75; false alarms <= 0.25 of model findings | any missed or partially detected defect |
| editing | every case passes | wrong outcome; change outside the allowed chapters; expected change not applied; protected statement altered; unauthorized change; inconsistency after the edit |

A chapter that answers its requirement with all available evidence and flags
only genuinely unavailable information is *satisfied*. `[Information needed: ...]`
marker questions are protected during a cosmetic rename by product contract, so
an old name left inside a marker is not a missed edit. A `clarification` case
also accepts `error:clarification_required` (the plan validator asked for the
missing value). Gates are explicit policy defaults, not calibrated accuracy
estimates; review threshold changes together with fixture changes.

### Transfer

For every chapter-writing fact linked to an extraction fact, the report records
one row per receiving extraction chapter: pair ID, chapter, priority, extraction
verdict, draft verdict, and an outcome: `transferred`,
`lost_in_drafting`, `lost_in_extraction`, or `recovered` (extraction missed it
but the drafter used the full source text). `transfer_rate` is the share of
extraction pairs covered whose linked aggregate draft verdict is also covered.
The draft verdict still covers any allowed draft chapter, so rows explicitly
carry `draft_scope: aggregate_allowed_chapters` and `draft_chapters`; they do
not establish that the fact reached every receiving draft chapter.
`claim_support_rate` is the share of judged claims fully supported (by the
source and, for chapter writing, by the drafter's input) and self-contained;
each other claim is one semantic failure. `drafts.json` keeps every revision the
production support check proposed for each chapter, applied or skipped with a
reason, and the viewer shows them under each chapter.

### Verification metrics

`defect_recall` counts `detected` defects. `strict_defect_recall` additionally
requires a cited finding with an expected category that names every expected
chapter. The validator turns every open gap into a fixed finding; those are
reported as `open_gap_findings` and never sent to the judge. Production
generation never creates evidence links, so, as in production, the validator
receives none and does not report missing links. Its answered-gaps pass reports
each open question that another chapter already answers.

## Run

From `climate-advisor/`:

```bash
# Every stage for every fixture, once; the label is shown in the viewer.
uv run python -m benchmark.cnb.scripts.evaluate --label baseline

# Selected stages or fixtures (repeat either flag).
uv run python -m benchmark.cnb.scripts.evaluate --fixture krakow-flood-drainage-plan --stage chapter_writing
uv run python -m benchmark.cnb.scripts.evaluate --fixture richfield-flood-risk --stage verification --stage editing

# Rebuild the viewer from saved runs (no model calls).
uv run python -m benchmark.cnb.scripts.publish
```

`--fixtures-dir` overrides the fixture corpus and `--results-dir` the results
folder. `--parallel` evaluates the fixtures concurrently in one process (about
the slowest fixture's time instead of the sum); by default they run one at a
time to keep provider load bounded. `--run-id` names the run folder (default: UTC time plus the label); an
existing run is never overwritten. There is no `--repeats` flag; run again and
compare the runs with `benchmark.cnb.scripts.compare`. A full run makes one
extraction, one draft per chapter, validator passes per chapter on the seeded
and the clean reference draft, up to seven edit plans per fixture, and five
judge calls per fixture. Harbor Point adds up to five chat turns. Nothing
runs it automatically. See [benchmark.md](../benchmark.md) for
comparing runs and baseline approval.

Live execution requires `OPENROUTER_API_KEY` and the usual Climate Advisor
settings. `llm_config.yaml` configures `models.cnb_golden_set_judge`
independently of the producer models. The judge uses a structured output schema
per stage, no tools, and a 15-minute request limit; one judgment per stage and
fixture, no voting.

Prompt paths are configured under `prompts.cnb_golden_set_extraction_judge`,
`prompts.cnb_golden_set_chapter_writing_judge`,
`prompts.cnb_golden_set_verification_judge`, and
`prompts.cnb_golden_set_editing_judge`, in
[`benchmark/cnb/prompts/`](../prompts/). Reports record
SHA-256 hashes of the loaded prompts of the evaluated stages, the analysis
contract version, and every producer and judge model.

## Results folder and viewer

Every run is saved in one results folder, `climate-advisor/output/cnb_golden_set/`
by default (gitignored); `--results-dir benchmark/cnb/results` saves a run with the
committed ones:

```text
output/cnb_golden_set/
├── index.html, app.js      # the viewer, copied from benchmark/cnb/viewer/
└── runs/
    ├── index.js            # summary of every run, for the run picker and comparison
    └── <run-id>/           # one evaluator invocation
        ├── report.md, report.json, llm_config.json, outputs/...
        ├── viewer.js       # immutable fixture and judgment snapshot
        └── review-bundle.zip # candidate, approved baseline and viewer
```

Open `output/cnb_golden_set/index.html` directly in a browser; no server is
needed. The evaluator publishes after every run: it snapshots the run (fixtures,
prompts, examples, outputs, judgments) into its `viewer.js` at run time, so old
runs stay readable after fixtures or prompts change, and refreshes the viewer and
`runs/index.js`. Publication failures are separate from quality failures and
return exit code 3. The viewer shows any run (picker in the top bar) by stage and by document,
and **Compare runs** shows the run history, headline metrics over time, and for
any two runs: what changed in models, prompts, sources and expectations, the
stage results A → B, and every expectation whose verdict changed. Reports
record the run ID, label, git commit (`-dirty-<diff hash>` for uncommitted
changes), every configured prompt's hash, and the LLM config and `uv.lock` hashes.

Each run folder contains:

- `report.md` and `report.json`: metrics, failures, evaluation errors, details
  (transfer table, validator findings, edit checks), and the
  structured judgments. No complete source documents.
- `usage` per fixture stage in `report.json` (a table in `report.md`): wall
  time, model requests, input/output/reasoning tokens, and the cost OpenRouter
  reports per response (its own charge plus, for bring-your-own-key requests,
  the provider's), also broken down by agent, keyed by the configured prompt
  that sent each request. `wall_seconds` is the whole run. The Compare runs page
  shows time and cost A → B and where the money goes. Runs saved before usage
  recording show no time or cost.
- `cost_complete` and `unpriced_requests` distinguish reported totals from missing
  billing evidence.
- `delivery.json`, `comparison.json/.md` and `review-bundle.zip`: execution and
  publication status, an explicitly approved baseline comparison when available,
  and an extract-and-open review package with matching immutable evidence.
- `outputs/<fixture>/analysis.json`: the raw extraction output, including the
  per-chapter quotations; its summary is saved here but never sent to the judge.
- `outputs/<fixture>/chapter_writing/drafts.json`: chapters with structured gaps
  and the support check's revisions.
- `outputs/<fixture>/verification/seeded_draft.json` and `findings.json`.
- `outputs/<fixture>/editing/cases.json`: outcome, applied changes, and edited chapters per case.
- `outputs/<fixture>/<stage>/judgment.json`: raw judge output, including invalid judgments.

Exit code 0 requires an approved passing evaluation and a comparable baseline.
Exit code 1 means a quality failure. Exit code 2 means the run ID already exists.
Exit code 3 means incomplete/unavailable evaluation, pending approval, incompatible
or missing baseline, or failed publication. Mixed runs retain quality failures
even when another stage is unavailable.

## Add or change a fixture

1. Add non-sensitive source Markdown in the production artifact format (for a
   PDF source, CityCatalyst's Mistral OCR assembly). Pin its SHA-256, format, language,
   and page count in `golden.json`.
2. Write extraction facts with exact evidence and valid locators, and topics.
   Define every receiving chapter and its mandatory/desirable priority explicitly.
   Do not duplicate a fact to assign it to multiple chapters. Spread facts across
   the document. Keep each passage as short as proves the fact, without table
   pipes at either end and without a caption that a list of tables repeats.
3. Write `drafting_input.json` with chapter-owned `required_fields`, then
   chapter-writing facts (with `extraction_fact` links) and expected gaps.
4. Run `--stage chapter_writing`, review the draft against the source, fix every
   claim the judge did not support, and save it as `reference_draft.json`
   together with the reviewed extraction.
5. Seed defects (exact, unique edits that keep marker/gap parity) and write edit
   cases, including at least one propagation case and one clarification case.
6. Obtain Product review of the proposed requirements against the source and
   template. Record the actual reviewer and ISO review date, set `approval.status`
   to `approved`, and copy `ground_truth_fingerprints(loaded)` from
   `benchmark.cnb.golden_set.core`. Never infer approval from a passing run.
7. Run the live evaluation. Inspect the outputs,
   the original evidence, and the judge explanations; explain intentional
   baseline, prompt, or threshold changes in review.

Model, reasoning, source prompt, tokenizer, or partition/excerpt/topic limit
changes invalidate production cached source analyses through
`source_analysis_contract_version`.
