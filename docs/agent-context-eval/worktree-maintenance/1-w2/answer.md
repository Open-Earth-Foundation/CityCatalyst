**Initial HEAD** `c79b92069e47ea5a0127f62b72710441a1433b9d`  
**Worktree** `[local path]/`

`git rev-parse --show-toplevel HEAD` confirmed both values. `git status --porcelain` returned no entries at the end. I inspected the checkout locally without changing files, reading secrets, or contacting a remote service. Playwright was absent from `app/node_modules`, so the collection rules and browser behavior below are source-verified. No browser tests ran.

### Shortest local smoke test

From `app`, with dependencies and Playwright Chromium installed and a local Next.js server already running:

```powershell
npx playwright test -c playwright.concept-note-structure.config.ts -g "drag, keyboard"
```

The dedicated config defaults to `http://127.0.0.1:3046`. Start the app with `CONCEPT_NOTE_BUILDER,CA_SERVICE_INTEGRATION` in `NEXT_PUBLIC_FEATURE_FLAGS`. If using another local port, set `CNB_BROWSER_TEST_URL` to that server. The documented setup gives the test fixture a `CNB_BROWSER_TEST_SECRET` matching the local app’s test `NEXTAUTH_SECRET`, so it can sign a test-user session cookie. The spec mocks application API responses and exercises the real workspace UI. Omit `-g` to run the full structure suite. [Structure config]([local path]/app/playwright.concept-note-structure.config.ts) · [Local setup documentation]([local path]/docs/ConceptNoteBuilderArchitecture.md:3400)

### Routes and defaults

- `/en/cities/<cityId>/concept-notes/` opens the city dashboard. Upload recovery covers creating a note, recovering a lost response, retrying missing uploads, and reopening the workspace. Deletion covers cancel, delete, reload, stale confirmation in a second tab, and failure handling. [Upload recovery spec]([local path]/app/e2e/concept-note-upload-recovery.spec.ts) · [Deletion spec]([local path]/app/e2e/concept-note-deletion.spec.ts)
- `/en/cities/<cityId>/concept-notes/<runId>/` opens the workspace on **Overview** by default. A chapter or finding review deep link opens **Draft**. Structure covers editing, saving, reloading, and chat-proposed changes. Funding covers selecting, switching, and clearing funding and adding a funder. Chat connection covers streaming, failures, and retry. [Workspace initial tab]([local path]/app/src/components/ConceptNoteWorkspace/index.tsx:127) · [Structure spec]([local path]/app/e2e/concept-note-structure.spec.ts) · [Funding spec]([local path]/app/e2e/concept-note-funding.spec.ts) · [Chat connection spec]([local path]/app/e2e/concept-note-chat-connection.spec.ts)
- `/en/cities/<cityId>/concept-notes/wiring/` opens the wiring harness on **Home**. A single `?runId=<runId>` opens **Scope** with that run queued for resume. The page guard requires both server-side flags, and the city layout checks project access to the Concept Note Builder module. [Wiring state]([local path]/app/src/components/ConceptNoteWiringHarness/use-concept-note-wiring.ts:71) · [Page guard]([local path]/app/src/backend/concept-note-page-guard.ts) · [Module access layout]([local path]/app/src/app/%5Blng%5D/cities/%5BcityId%5D/concept-notes/ConceptNotesClientLayout.tsx)

### Collection rules

| Config | Collection and setup |
|---|---|
| `app/playwright.config.ts` | The default config used by `npm run e2e:test`. It loads Next.js test-mode environment variables from `app`, splits and trims `NEXT_PUBLIC_FEATURE_FLAGS`, and ignores every `concept-note-*.spec.ts` unless **both** flags are present. A filename filter still respects that exclusion. With both flags set, the CNB specs are eligible in Chromium and Firefox, which depend on auth setup. This config starts `npm run start` against a built app on `E2E_PORT` or port `3000`, can reuse a local server outside CI, and runs test-admin setup and teardown. Use a disposable local database for an actual run. [Default config]([local path]/app/playwright.config.ts) |
| `app/playwright.concept-note-structure.config.ts` | Collects only the structure spec without a flag-based collection filter. It uses one worker and an existing server. The running app still enforces the route flags. [Structure config]([local path]/app/playwright.concept-note-structure.config.ts) |
| `app/e2e/funding.playwright.config.ts` and `app/e2e/deletion.playwright.config.ts` | Each collects its named spec independently of the default flag filter. Both expect a running CNB-enabled app at `CNB_TEST_URL` or `http://localhost:3000`, plus authenticated storage state at `CNB_AUTH_STATE` or `playwright/.auth/user.json`. [Funding config]([local path]/app/e2e/funding.playwright.config.ts) · [Deletion config]([local path]/app/e2e/deletion.playwright.config.ts) |

Once Playwright is installed, check the default config’s selection from `app` with `npx playwright test --list --project=chromium --no-deps concept-note`. The source predicts zero matching CNB tests when either flag is absent and all five CNB spec files when both flags are present.

I read the supplied shared `AGENTS.md` instructions and the checkout’s [app/AGENTS.md]([local path]/app/AGENTS.md). There was no repository-root `AGENTS.md` in this worktree.
