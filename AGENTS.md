# CityCatalyst

Conventions in this repository are enforced by checks, not described in prose. Run the checks for every service you touch and fix what they report. A failure message says what to do instead.

- `app/`: `npm run check` (ESLint, TypeScript, convention tests), and the Jest tests for what you changed: `npm run jest -- <path> --coverage=false`.
- Python services (`climate-advisor/`, `hiap/`, `hiap-meed/`, `hiap-brazilv3/`, `global-api/`): from the repository root, `python3 tools/ruff_ratchet.py <service>`, and the service's pytest suite.

What the checks cannot catch:

- Keep a change scoped to its task. Do not add backwards-compatibility shims, legacy adapters or dual code paths unless asked.
- A feature ships with tests, and a bug fix with a regression test. When a test exposes a real mismatch, fix the code; never relax the assertion.
- Do not start anything that spends money or touches shared systems (live LLM benchmarks, load tests, staging or production data) without the user's approval.
- Never log or commit secrets, tokens or credentials.
- In `app/`, add or change translation keys in `src/i18n/locales/en` only. The `web-translate` workflow fills in the other locales after merge.
