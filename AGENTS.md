# CityCatalyst

## Shared skills

Edit `.agents/skills/<name>/`, including its `SKILL.md`, scripts and references. Cursor, Codex and [Kiro CLI 3.7.1+](https://kiro.dev/docs/cli/skills/#skill-scope) read this directory directly. Claude Code uses the committed copies in `.claude/skills/`. A normal clone needs no setup.

After adding, changing, renaming or deleting a skill, run `python tools/sync_skills.py` from the repository root and commit both directories together. Reserve tracked files in `.claude/skills/` for generated copies. Run `python tools/sync_skills.py --check` to check for drift without writing files, as CI does.

## Service checks

Agents must invoke the convention checks for every service they touch before handing back work. These are local agent rules; do not add GitHub Actions jobs or deployment gates for them. Fix reported violations and include the commands and results in the handoff. If a check cannot run, state the blocker rather than claiming it passed.

- Use the merge base with the branch's target as `<base>` (for a PR targeting develop: `git merge-base HEAD origin/develop`).
- `app/`: run `npm run check` (ESLint, API handler origins, TypeScript and opt-in convention suites), `npm run check:baselines -- <base>`, and relevant Jest tests: `npm run jest -- <path> --coverage=false`. Files named `*.agent.ts` run only through `test:conventions`; ordinary Jest discovery remains unchanged.
- Python services: from the repository root run `python3 tools/ruff_ratchet.py <service> --base <base>`. Use `--allow-initial-baseline` only when first introducing the convention baselines. Do not increase existing allowances. Then run the applicable explicit command below from that service's directory, plus its relevant non-external pytest tests. Files named `agent_conventions.py` are intentionally outside ordinary pytest discovery.

| Service           | Agent convention command                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- |
| `climate-advisor` | `uv run pytest --import-mode=importlib service/tests/agent_conventions.py`                                          |
| `hiap`            | `uv run pytest tests/unit/agent_conventions.py`                                                                     |
| `hiap-meed`       | `uv run pytest tests/unit/agent_conventions.py`                                                                     |
| `hiap-brazilv3`   | `uv run pytest tests/unit/agent_conventions.py`                                                                     |
| `global-api`      | `python -m pytest tests/agent_conventions.py` (use the service's installed environment)                             |

Additional rules for affected changes:

- Python package/import changes: run `uv run --no-project --with ruff==0.17.6 python .github/scripts/check-python-conventions.py <base>` from the repository root. Changes to the checker or ratchet also require `python3 -m unittest discover -s .github/scripts/tests -v`.
- Changes to a uv service's dependencies: run `uv lock --check` from that service.
- New app migrations: commit them, apply them to an isolated local test database, then from `app/` run `node scripts/check-migration-rollbacks.cjs <base>` to verify rollback and re-application. Never point this command at a shared database.
- Global API migration changes: run `python scripts/generate_schema.py` in `global-api/` and commit the regenerated physical model. The generator replays the migration files and needs no database.
- CityCatalyst/Climate Advisor deployment configuration: run `uv run --no-project --with PyYAML==6.0.3 python .github/scripts/test_cc_ca_deployment.py` from the repository root. Kubernetes RBAC changes require the app convention command as well.

What the checks cannot catch:

- Keep a change scoped to its task. Do not add backwards-compatibility shims, legacy adapters or dual code paths unless asked.
- A feature ships with tests, and a bug fix with a regression test. When a test exposes a real mismatch, fix the code; never relax the assertion.
- Do not start anything that spends money or touches shared systems (live LLM benchmarks, load tests, staging or production data) without the user's approval.
- Never log or commit secrets, tokens or credentials.
- In `app/`, add or change translation keys in `src/i18n/locales/en` only. The `web-translate` workflow fills in the other locales after merge, but only for missing keys: when an English string changes meaning, use a new key so the other locales are retranslated.
- Climate Advisor routes that write or read user data must validate the user's bearer at CityCatalyst with the CA service key. Never trust a `user_id` from the body, a token stored on a thread, or an identifier from the client or the model.
- The bulk HIAP scheduler (app cron `check-hiap-jobs`) runs one batch at a time: it starts the next batch only after a job has finished or when no job is pending. HIAP keeps tasks in per-process memory on one replica, so do not add workers or replicas.
- In `hiap-meed`, a legal-dataset fetch failure must fail prioritization, and blocked legal verdicts are removed before scoring. Never make the legal fetch fail-open like telemetry.
