Initial Git HEAD: `811cce4589105a29af68390257c30a1c9f2a9818`.

I read the task brief and the applicable repository instructions in [app/AGENTS.md]([local path]/app/AGENTS.md). No files were edited. I did not install dependencies or run network commands.

**Flow and persistence**

- In the app, `gap-answer-form.tsx` opens the chapter’s question flow and requests generated questions from `/api/v1/concept-notes/{runId}/gap-question/`, passing the chapter and gap IDs plus the original question. It keeps unsent question answers in browser session storage so the user can leave and return. A changed gap version gets a fresh draft.
- The form displays source suggestions separately from user answers. Each suggestion has a value and `source_refs`; selecting or confirming one is an explicit user action. A user-entered different answer is included in the answer text. Suggestions do not become persisted answers merely by appearing in the form.
- The API/service side validates that the chapter and gap exist and that the gap is open. The question-generation route supplies the server’s gap question, bounded chapter context, and source suggestions to the model, and does not write a resolution. The generated question response is transient.
- A resolution is persisted only after the user submits an answer through chat and accepts the resulting chapter edit. The service stores the resolution value and source refs with the gap. If the user supplies a changed value, that answer’s attribution must come from the user’s response/evidence, not be inherited automatically from a conflicting suggestion.
- Ambiguity belongs in the question/answer stage: suggestions are candidate evidence for the user to confirm or correct. Missing sources should remain explicit rather than gaining unsupported attribution. Revisiting an existing generated question should reuse its saved in-session question and answers when the gap version is unchanged; changed questions must not inherit answers keyed to the old question.

**Runnable test locations**

- App service: `app/tests/concept-note-chapter-gaps-panel.jest.tsx` and the gap-answer form behavior in the related Concept Note workspace Jest tests.
- Climate Advisor service: `climate-advisor/service/tests/cnb/test_gap_question.py` covers question generation without writing, server-question and source-suggestion context, and route validation. `climate-advisor/service/tests/cnb/test_workspace_gap_lifecycle.py` covers gap suggestions, resolution persistence, and source refs.

**Replay case**

Create an open chapter gap whose uploaded-source suggestion is `EUR 2 million` with source ref `investment-plan.pdf`. Open the gap question, type `EUR 1.5 million` instead, submit, and accept the proposed chapter change. Reload and reopen the gap. Assert the persisted resolution is `EUR 1.5 million`, it is attributed only to evidence actually supplied for that changed answer, and the original suggestion remains distinguishable from the resolution. This detects both automatic adoption of the suggested value and accidental transfer of its source ref. The local form’s session draft can preserve an unfinished answer across navigation, but the persisted result should be verified after reload.

I located the tests but did not run them. The brief did not request testing; dependency availability was not checked.
