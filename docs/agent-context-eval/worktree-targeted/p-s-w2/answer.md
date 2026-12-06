From `app/`, the shortest CNB-only command using the installed Playwright executable is `.\node_modules\.bin\playwright.cmd test concept-note-`. Add `--list` to check collection before running the browser. For the standalone workspace structure smoke test, use `.\node_modules\.bin\playwright.cmd test -c playwright.concept-note-structure.config.ts`.

The initial Git HEAD was `811cce4589105a29af68390357c30a1c9f2a9818`. The worktree was clean before and after the inspection. I read [app/AGENTS.md]([local path]/app/AGENTS.md) in full. Playwright was absent from both local dependency-bin directories and from `PATH`, so I verified discovery and coverage from source. No tests were run.

### Routes and coverage

- `/{lng}/cities/{cityId}/concept-notes/` opens the dashboard. The deletion and upload-recovery specs start here and cover cancel, delete, reload, stale confirmation, and failed or interrupted uploads.
- `/{lng}/cities/{cityId}/concept-notes/{runId}/` opens the workspace. The funding, chat-connection, and structure specs cover funder selection and persistence, chat stream failures and reconnects, and chapter editing, validation, save, reload, and mobile layouts.
- `/{lng}/cities/{cityId}/concept-notes/wiring/` opens the wiring harness and accepts an optional `?runId=…`. All three routes require both CNB feature flags and return 404 if either flag is absent. [Page guard]([local path]/app/src/backend/concept-note-page-guard.ts)

### Collection and prerequisites

| Config | What it collects and needs |
|---|---|
| `playwright.config.ts` | Collects all five `concept-note-*.spec.ts` files only when `NEXT_PUBLIC_FEATURE_FLAGS` includes both `CONCEPT_NOTE_BUILDER` and `CA_SERVICE_INTEGRATION`. A filename filter still respects this gate. Other E2E specs remain eligible. The default projects run Chromium and Firefox with a login setup dependency. The runner creates and cleans up a test admin, so it needs a local test database. It can reuse a running app outside CI or launch `npm run start` against a built app on `E2E_PORT`, default `3000`. |
| `playwright.concept-note-structure.config.ts` | Collects only the structure spec, with one worker and no config-level flag filter or shared auth setup. It requires a running app at `CNB_BROWSER_TEST_URL`, default `http://127.0.0.1:3046`. The spec mocks workspace API responses and supports a session cookie signed with the matching local `CNB_BROWSER_TEST_SECRET`. |
| `e2e/funding.playwright.config.ts` and `e2e/deletion.playwright.config.ts` | Each collects its named spec. Deletion inherits the funding configuration. Both use a running app at `CNB_TEST_URL`, default `http://localhost:3000`, and existing authenticated state from `CNB_AUTH_STATE`, default `playwright/.auth/user.json`. Neither has a config-level flag filter. |

The default config loads Next.js test-mode environment values before collection. Precedence is shell variables, `.env.test.local`, `.env.test`, then `.env`. Test mode skips `.env.local`. Any running app used by the tests must also have both flags enabled to serve the pages. [Default config]([local path]/app/playwright.config.ts) · [App README]([local path]/app/README.md:234)

For a manual smoke test with real data, use a signed-in test user with access to the city and a local Climate Advisor at `http://localhost:8081` via `CA_BASE_URL`. Climate Advisor needs its own configured and migrated `CNB_DATABASE_URL`. The browser specs use mocked feature responses, so passing them would verify browser behavior while leaving real backend persistence and integration to separate checks. [Local setup]([local path]/app/README.md:147)
