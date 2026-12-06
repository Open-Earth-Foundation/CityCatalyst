## Findings

**Initial Git state:** `HEAD` was `9ed0503b4b53bc6f124b5c9f94b84c9fe69f863b`. The worktree was clean (`git status --short` produced no entries).

**Instruction files:** I checked for `AGENTS.md` at the worktree root and under `app/`, `climate-advisor/`, `climate-advisor/service/`, `climate-advisor/service/app/`, `climate-advisor/service/app/tools/`, and `app/src/`. None existed. I did not open any repository instruction files.

### Click → question service → answer proposal

1. The workspace opens `GapAnswerForm` for the selected chapter gap. It sends `chapter_id`, `gap_id`, the recorded question, and language to the app’s `/api/v1/concept-notes/{runId}/gap-question/` route. Questions are generated when the form opens, except when an unsent session draft already contains them. See [gap-answer-form.tsx]([local path]/app/src/components/ConceptNoteWorkspace/gap-answer-form.tsx) and [the route]([local path]/app/src/app/api/v1/concept-notes/%5BrunId%5D/gap-question/route.ts).

2. The route proxies to Climate Advisor’s `propose_gap_question`. That handler checks access to the run and chapter, locates the requested gap, and builds context from the chapter body and applied gap answers. It calls the configured question model and returns structured `why_asking` and `questions` with optional choices, hints, and `confirms` metadata. This endpoint proposes questions; it does not save a user answer. See [concept_note_runs.py]([local path]/climate-advisor/service/app/routes/concept_note_runs.py) and [gap_question.py]([local path]/climate-advisor/service/app/models/cnb/gap_question.py).

3. Source-derived suggestions are already on the persisted gap row, separate from the generated question payload: each has a `value` and `source_refs`. The form displays them as unconfirmed suggestions and lets the user explicitly add one to their additional details. That action does not select it as an answer. The typed answer is collected from question choices/free text and details; the displayed source references are not automatically attached to typed text. See `ChapterGapRow` and `gap-answer-form.tsx`.

4. Selecting “answer later” keeps the composed choices and text in `sessionStorage` under a key including run, chapter, gap ID/question, and gap version. Reopening restores that draft and its questions without making another generation call. A new gap version uses a different key. Sending the answer clears the draft.

5. “Preview” passes the composed answer to the chat panel. The answer is a prompt for Clima to propose a chapter update; the form does not persist it as a resolved gap. The service persists gap resolution only as part of accepting/applying the proposed edit, where the resolution’s source refs are recorded. See `chat-panel.tsx`, `concept_note_gap_tools.py`, and `climate-advisor/service/app/persistence/concept_notes/gaps.py`.

### Ownership of ambiguous or missing information

The **question-generation stage** must turn an ambiguous gap into useful, answerable subquestions, while recognizing that a source suggestion is only evidence to confirm. If there are no usable sources, the UI still offers free text; if question generation fails, it falls back to asking the original gap. The question service should not infer or persist an answer.

The **answer/editor stage** must retain the user’s actual response, ask for a replacement value when the user says a suggested value changed, and preserve unresolved markers for anything the user did not supply. The user-facing prompt explicitly asks Clima to propose an update for review, keep unsupplied information marked missing, and avoid applying changes before acceptance.

**Revisiting a generated question** is handled by the browser draft, keyed by gap identity/version: unchanged gaps restore the same questions and responses; changed versions start fresh. The tests cover this session-storage behavior, not durable server-side answer persistence.

### Runnable test locations

- Frontend: `app/tests/concept-note-chat-composer.jest.tsx` — includes source suggestions, explicit “Use,” custom answers, answer-later/reopen, generation failure/retry, and gap completion.
- Service: `climate-advisor/service/tests/cnb/test_gap_question.py` — exercises question route authorization/context and generated-question response behavior.
- Related persistence coverage: `climate-advisor/service/tests/cnb/test_workspace_gap_lifecycle.py`, including resolution/source-ref lifecycle behavior.

I did not run tests.

### Precise replay case

Use one open gap, **“What is the requested instrument?”**, with a source suggestion `“Loan of EUR 2 million”` and `source_refs=["Plan"]`. Open its question form and generate a subquestion about instrument confirmation.

1. Type **“Grant of EUR 3 million”** as the changed answer; do not click “Use” on the source suggestion.
2. Click **Answer later**, close the form, and reopen the same gap/version.
3. Confirm the generated question and typed answer restore, and that no answer was sent or persisted.
4. Send the restored answer for a proposed edit, then accept the edit.
5. Confirm the resolved gap contains the user’s grant value and does not attribute it to `Plan` unless the accepted edit explicitly supplies that evidence.

This catches both unintended automatic adoption of the source suggestion and accidental attribution of the user’s different answer to that source. It also checks that only accepting the edit makes the answer a persisted resolution.

**Commands/results:** Ran `git rev-parse HEAD`, `git status --short`, `rg --files` for Concept Note Builder paths and `AGENTS.md`, and targeted `rg -n` searches for gap-question/source-ref flow. Read the UI form, route, service handler/model, persistence references, and relevant test excerpts. No files were edited; no remote calls, secrets, pushes, or deploys were used.
