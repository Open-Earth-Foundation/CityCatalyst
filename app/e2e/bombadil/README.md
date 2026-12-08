# Bombadil browser scenarios

Bombadil runs actions in Chromium and tests properties of the browser state after each action. An action generator reads the current page and offers actions that make sense there. For example, the template scenario lets Bombadil choose among the available workspace tabs and the template button. The Clima scenario offers a narrower set of actions to take one proposal through the approval flow. A failed property points to a step in the trace, with its input and screenshot. Bombadil's general browser checks cover technical errors. Product rules, such as requiring approval before changing chapter order, are explicit assertions.

## Run locally

From `app`, install the pinned Bombadil package next to the scenario files and install Chromium if Playwright has not already downloaded it.

```sh
npm install --prefix e2e/bombadil --no-save --package-lock=false @antithesishq/bombadil@0.8.0
npx playwright install chromium
```

Use a QA account's Playwright storage state for the target origin. Keep that file out of Git. Use an English-language URL and a disposable note or QA inventory. Select an existing note with a template and a generated draft for the CNB runs. The Clima test expects at least two chapters. For Stationary Energy, choose a working QA inventory with a usable connected dataset and no active draft.

```sh
node e2e/bombadil/run.mjs cnb-template "$CNB_QA_URL" "$QA_STORAGE_STATE"
node e2e/bombadil/run.mjs cnb-review "$CNB_QA_URL" "$QA_STORAGE_STATE"
node e2e/bombadil/run.mjs cnb-clima "$CNB_QA_URL" "$QA_STORAGE_STATE"
node e2e/bombadil/run.mjs stationary-energy "$STATIONARY_ENERGY_QA_URL" "$QA_STORAGE_STATE"
```

| Scenario            | What it exercises                                                                                                                                                                                                                                                    |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `cnb-template`      | Selects alternative workspace tabs and opens the template preview without crashing the workspace. The Jest regression supplies the specific missing-`required_fields` response.                                                                                      |
| `cnb-review`        | Runs the combined **Review & export** wizard. Simulates HTTP 409 once per chapter request, checks the incomplete-review messaging and PDF acknowledgement, then lets the retry use the real endpoint. Use a test draft that is exportable after a successful review. |
| `cnb-clima`         | Sends a real prompt to reorder and rename chapters. It checks the proposal and saved structure before permitting the confirmation click, then checks the result after reload. The test edits the supplied QA note.                                                   |
| `stationary-energy` | Asks real Clima which connected sources are available, checks the stream, and starts a working draft through the UI. It checks for usable proposals. The run leaves the working draft in QA. Saving to the inventory is outside this scenario.                       |

The runner writes `trace.bin` and the browser recording beneath `app/test-results/bombadil` when run from `app`. Use `BOMBADIL_OUTPUT_DIR` to choose another folder or `BOMBADIL_CDP_PORT` when running more than one session. View the recorded steps with the same Bombadil version.

```sh
e2e/bombadil/node_modules/.bin/bombadil browser inspect path/to/trace.bin
```

[Browser defaults](https://antithesishq.github.io/bombadil/browser/3.3-default-properties-and-action-generators.html) · [Action generators](https://antithesishq.github.io/bombadil/browser/3.4.4-action-generators.html) · [External browser runner](https://antithesishq.github.io/bombadil/browser/5.1.2-bombadil-browser-test-external.html)
