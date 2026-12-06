Initial Git HEAD was `8896113ba44744e37dc059c31f610486f0237b84`. The worktree was clean before and after the review. I explicitly read `app/AGENTS.md` in full and consulted the local setup and Playwright sections of `app/README.md`. I inspected the five CNB browser specs and four Playwright configs. Test execution and collection were unverified because the worktree lacked a local Playwright executable. No files changed and no network commands ran.

### Shortest local run

From `app/`, with Playwright and its browser binaries already available:

```powershell
$env:NEXT_PUBLIC_FEATURE_FLAGS = 'CONCEPT_NOTE_BUILDER,CA_SERVICE_INTEGRATION'
.\node_modules\.bin\playwright.cmd test concept-note-
```

Append `--list` to inspect collection without running the browser scenarios. The default config reads flags in Next.js test mode. Shell variables win, followed by `.env.test.local`, `.env.test`, and `.env`. Test mode skips `.env.local`. If either flag is missing, the config excludes every `concept-note-*.spec.ts` file while still collecting other E2E tests. A reused server needs the same flags in its own environment.

### Routes and coverage

- `/en/cities/<cityId>/concept-notes/` is the dashboard. `concept-note-deletion.spec.ts` covers cancellation, deletion, stale confirmations, and failure recovery. `concept-note-upload-recovery.spec.ts` covers lost responses, reload, partial failures, and retry behavior.
- `/en/cities/<cityId>/concept-notes/<runId>/` is the workspace. `concept-note-structure.spec.ts` covers editing, reordering, validation, save/reload, and mobile layouts. `concept-note-chat-connection.spec.ts` covers successful replies, stream failures, and reconnects. `concept-note-funding.spec.ts` covers browsing, selecting, switching, clearing, and adding funders.
- `/en/cities/<cityId>/concept-notes/wiring/` opens the wiring harness and accepts an optional `?runId=…`. It shares the CNB feature gate.
- In the funding dialog, choosing a funder with exactly one programme preselects it. The user can deselect it before saving. Funders with zero or multiple programmes start with no programme selected. The funding spec checks the single-programme toggle and saved selection after reload.

### Configs and prerequisites

| Config relative to `app/` | What it collects and needs |
|---|---|
| `playwright.config.ts` | Collects all five CNB specs when both flags are set. Runs Chromium and Firefox with an auth setup project and global admin setup/teardown. Uses `localhost:3000` or `E2E_PORT`. It can reuse a local server outside CI. Otherwise it runs `npm run start`, which needs a built app. The auth setup needs a working test database. |
| `playwright.concept-note-structure.config.ts` | Collects only the structure spec without the default config’s collection gate or auth setup. Expects a running app at `CNB_BROWSER_TEST_URL`, defaulting to `http://127.0.0.1:3046`. The spec can create a test session cookie using `CNB_BROWSER_TEST_SECRET` when configured to match the local server. |
| `e2e/funding.playwright.config.ts` and `e2e/deletion.playwright.config.ts` | Collect one spec each and skip the default config’s collection gate and setup. Both expect a running CNB-enabled app at `CNB_TEST_URL`, defaulting to `http://localhost:3000`, with authenticated storage state from `CNB_AUTH_STATE` or `playwright/.auth/user.json`. |

For a single structure spec, run `.\node_modules\.bin\playwright.cmd test -c playwright.concept-note-structure.config.ts` from `app/`. The dedicated configs bypass the runner’s flag filter. The running app still enforces the route gate and access checks.

The browser specs stub feature responses. For a manual smoke test using real feature data, the app README also calls for an authenticated user with access to a CNB-enabled city project, Climate Advisor at `http://localhost:8081` via `CA_BASE_URL`, and a configured, migrated Climate Advisor `CNB_DATABASE_URL`.
