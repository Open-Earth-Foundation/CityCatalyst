# CNB golden set fixtures

Each folder here is one fixture of the Concept Note Builder golden set: the
source document (`source.md`, plus an optional pinned `source.pdf` kept out of
git), `golden.json` with the expectations for every stage, `drafting_input.json`
and the frozen `reference_draft.json`. The evaluator
(`benchmark/cnb/scripts/evaluate.py`) and the schemas in
`benchmark/cnb/golden_set/models.py` describe how they are loaded and scored;
[DELIVERY.md](../DELIVERY.md) covers live runs, PDF placement and baseline approval.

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

## Add or change a fixture

1. Add non-sensitive source Markdown in the production artifact format (for a
   PDF, CityCatalyst's Mistral OCR assembly). Pin its SHA-256, format, language,
   and page count in `golden.json`.
2. Write extraction facts with exact evidence and valid locators, and topics.
   Define every receiving chapter and its mandatory/desirable priority explicitly.
   Do not duplicate a fact to assign it to multiple chapters.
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
7. Run the deterministic tests (`uv run pytest benchmark/cnb/tests -q`) and the
   live evaluation. Inspect the outputs, the original evidence, and the judge
   explanations; explain intentional baseline, prompt, or threshold changes in
   review.
