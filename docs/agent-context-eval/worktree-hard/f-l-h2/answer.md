## Findings

**Initial worktree state:** HEAD was `c79b92069e47ea5a0127f62b72710441a1433b9d`, on branch `t3/trace-concept-note-answers-1`. `git status --short --branch` showed no changed or untracked files.

**Local instruction files opened:** `app/AGENTS.md` and `climate-advisor/AGENTS.md`. The user-provided `AGENTS.md` instructions were also treated as applicable. No files were edited.

### Click to answer, and back

- The chapter panel shows open/processing gap records and legacy “information needed” markers. Clicking its answer action selects that gap and sends it to the workspace chat flow. The UI test confirms the selected gap object and ID are passed to `onAnswerGap`: `app/tests/concept-note-chapter-gaps-panel.jest.tsx`.
- `gap-answer-form.tsx` displays any suggestions on the selected open gap. Each suggestion is a `{ value, source_refs }` object. The source refs are rendered alongside that value as attribution. Suggestions are presented as candidate evidence, not prefilled answers.
- The form assembles the user’s selected/custom answers and sends them through `onAnswer`; unsent answers are retained for the browser session. Its comments describe “changed” as a free-text answer and say choices are user answers, not inferred project facts. Submitting through chat is not itself a persisted chapter answer.
- The service’s `build_gap_list` returns open gaps and attaches their suggestions; `concept_note_gaps` is a read-only lookup tool. The service test verifies a suggestion’s value and `source_refs` survive listing and that closed gaps do not repeat stale suggestions: `climate-advisor/service/tests/cnb/test_concept_note_gap_tools.py`.
- The answer becomes a persisted gap resolution when chapter drafting processes an answer and closes the gap. In `chapter_drafting.py`, only gaps with cited new-source answers may close, and the resolution carries an answer and source evidence. A subsequent gap listing can expose `filled_from` from the resolution’s source refs. That persisted resolution is distinct from a mere suggestion.

### Where ambiguity and missing evidence belong

The question-answer interaction must handle ambiguity: a source value is a proposal to review, and if the user enters a different value, the user-authored value must be sent as the answer. The source suggestion and its attribution should remain available as evidence; selecting or displaying it should not silently adopt it.

Missing sources also need explicit handling in the answer/drafting stage. A gap lookup only reports the missing question and any candidate suggestions; it does not resolve it. Without cited new-source evidence, a service-side flow must not close the gap as source-answered. The user can answer from their own knowledge, but the result should not be attributed to an uploaded source without supporting refs.

Revisiting an already generated question should reuse the existing gap and its current state, rather than generate a duplicate or resurrect a resolved gap. The UI test covers that resolved gaps are not resurrected from document markers; the service test checks that closed gaps omit stale suggestions.

### Runnable tests and replay case

Focused tests exist on both sides:

- App: `app/tests/concept-note-chapter-gaps-panel.jest.tsx` — panel selection and routing of an exact gap into chat.
- Service: `climate-advisor/service/tests/cnb/test_concept_note_gap_tools.py` — suggestion/source-ref representation, open versus closed gap listing, and read-only tool behavior.

A precise replay case for guarding against automatic adoption or lost attribution:

1. Create an open chapter gap whose suggestion is `{value: "PLN 1.92 billion", source_refs: ["Investment_Plan"]}`.
2. Open that gap, type `PLN 2.1 billion` as the answer, and submit.
3. Reload and revisit the same gap.
4. Verify the persisted resolution contains the user’s `PLN 2.1 billion`, not the suggestion; the uploaded file ref remains attached only where evidence supports it; and the gap’s state/listing is consistent with the resolution. A source-only answer should preserve `Investment_Plan` through `source_refs` and expose it as `filled_from` after resolution.

### Commands and results

- `git status --short --branch; git rev-parse HEAD; rg --files ...` — clean worktree, recorded HEAD, located app/service sources and tests.
- Opened `app/AGENTS.md` and `climate-advisor/AGENTS.md`; searched their associated code and tests with `rg`.
- No tests were run.
