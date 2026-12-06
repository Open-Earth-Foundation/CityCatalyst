Initial Git HEAD `9ed0503b4b53bc6f124b5c9f94b84c9fe69f863b`  
Worktree `[local path]/`

`git rev-parse --show-toplevel HEAD` confirmed the isolated T3 worktree. `git status --short` returned no entries before and after the review.

### Shortest local smoke test

From `app`, with Playwright and Chromium installed, a local app running on port 3000, and a local test-user session saved as `app/playwright/.auth/user.json`:

```powershell
npx playwright test -c e2e/funding.playwright.config.ts -g 'browse, inspect, select'
```

This exercises the actual workspace UI with mocked API responses. It covers browsing the catalogue, selecting a funder and programme, reloading, switching, and clearing the selection. The app needs `NEXT_PUBLIC_FEATURE_FLAGS` to include `CONCEPT_NOTE_BUILDER,CA_SERVICE_INTEGRATION`. For a different local port or session file, use `CNB_TEST_URL` or `CNB_AUTH_STATE`. [Funding spec]([local path]/app/e2e/concept-note-funding.spec.ts:236) · [Funding config]([local path]/app/e2e/funding.playwright.config.ts:3)

**Default selection.** The funding dialog opens with the saved selection, if any. Choosing a funder with exactly one programme preselects that programme, and the user can deselect it. Choosing a funder with zero or multiple programmes leaves the programme unset. The funding spec asserts the sole-programme behavior and checks that a confirmed selection survives reload. [Funding dialog]([local path]/app/src/components/ConceptNoteWorkspace/funding-selection-dialog.tsx:132)

### Routes and coverage

- `/en/cities/<cityId>/concept-notes/` is the dashboard. `concept-note-upload-recovery.spec.ts` covers initial upload retries, partial failures, and reopening a workspace. `concept-note-deletion.spec.ts` covers cancel, deletion, reload, and stale confirmation in a second tab.
- `/en/cities/<cityId>/concept-notes/<runId>/` is the workspace. The funding spec also covers creating and importing a funder. `concept-note-structure.spec.ts` covers chapter reordering, editing, validation, save and reload, chat proposals, and mobile layouts. `concept-note-chat-connection.spec.ts` covers streaming, failures, retries, and static visuals.
- `/en/cities/<cityId>/concept-notes/wiring/` is the wiring harness. All three pages call the same feature guard, which returns 404 if either flag is missing. [Route files]([local path]/app/src/app/%5Blng%5D/cities/%5BcityId%5D/concept-notes) · [Page guard]([local path]/app/src/backend/concept-note-page-guard.ts:5)

### How Playwright collects the tests

| Config from `app` | Collection and setup |
|---|---|
| `playwright.config.ts` | Loads Next’s test environment and ignores every `concept-note-*.spec.ts` unless **both** flags are present. With both enabled, the default config collects all five CNB specs for Chromium and Firefox, with an authentication setup project. It manages a test admin and starts the built app with `npm run start` unless it reuses an existing local server. A fresh run needs an app build and a configured local test database for setup. |
| `e2e/funding.playwright.config.ts` | Collects only the funding spec. Uses an already-running local app and an authenticated storage-state file. |
| `e2e/deletion.playwright.config.ts` | Inherits the funding config and switches the match to the deletion spec. |
| `playwright.concept-note-structure.config.ts` | Collects only the structure spec against an already-running app, defaulting to `http://127.0.0.1:3046`. Its spec can generate a test session cookie using `CNB_BROWSER_TEST_SECRET` when configured for the local server. The config has no auth setup project or storage-state default. |

The dedicated configs collect their matching specs independently of the default config’s flag filter. The running app still enforces the route guard. To check **collection only** after dependencies are installed, run `npx playwright test --list --project=chromium --no-deps concept-note-` from `app` with both flags enabled, then repeat with either flag absent. [Default config]([local path]/app/playwright.config.ts:5) · [Deletion config]([local path]/app/e2e/deletion.playwright.config.ts:1) · [Structure config]([local path]/app/playwright.concept-note-structure.config.ts:1)

**Observed locally.** `Test-Path` returned `False` for `app/node_modules/.bin/playwright.cmd` and `app/.next`. Collection and browser outcomes are therefore source-derived. I ran no install or browser test, changed no files, read no secret values, and contacted no remote service. I followed the `AGENTS.md` instructions supplied in the task. `git ls-files '*AGENTS.md'` and `rg --files --hidden -g AGENTS.md -g '!.git'` found no additional repository instruction file. I also read the local funding test instructions in the [CNB architecture document]([local path]/docs/ConceptNoteBuilderArchitecture.md:2013).
