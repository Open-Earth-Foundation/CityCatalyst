---
name: repo-doc-audit
description: One-off full repository audit for documentation health (docstrings, README, architecture, scripts conventions). Use explicitly when requested.
disable-model-invocation: true
---

# repo-doc-audit

This is a **one-off**, repo-wide documentation audit. It is intentionally **not** automatic because it can be expensive and noisy.

## When to use

- Use this skill when the user asks for a **full repo documentation audit** or “is everything up to date?”
- Use after large refactors, restructurings, or major feature additions.

## Goal

Produce an actionable report (and optionally fixes) across:

- `README.md` accuracy (setup/run/config/troubleshooting)
- `architecture.md` accuracy (diagrams and component naming)
- Script docstrings and runnable-script conventions
- Consistency between dependency docs and each service’s actual manifests and lockfiles (e.g., `package.json` / `package-lock.json`, `pyproject.toml` / `uv.lock`, or `requirements.txt`)
- Presence of documented env vars in the applicable service’s example file (e.g., `app/env.example` or `hiap-meed/.env.example`); never copy secret values

## Audit method (recommended)

### 1) Establish repo “truth” from code and configs

- Identify real entrypoints (commands in `README.md`, modules with `__main__`, top-level scripts).
- Identify configuration files that control runtime (e.g., model/provider selection, pipeline toggles).
- Identify output folders and naming conventions from code paths.

### 2) Read and validate key docs against truth

- `README.md`
  - Commands exist and match actual flags/paths.
  - Setup instructions match dependency source of truth policy.
  - Output structure matches code behavior.
- `architecture.md`
  - Components referenced exist in the repo.
  - Diagrams reflect current flow and naming.
- Module-level READMEs (if present in modules)
  - Do they describe actual behavior and entrypoints?

### 3) Script/docstring audit (repo-wide)

For any file that looks runnable (heuristics):

- Located under a `scripts/` folder, OR
- Mentioned in docs as an entrypoint, OR
- Contains `if __name__ == "__main__":`, OR
- Imports `argparse` and defines `main()`

Apply the following Python conventions to runnable Python files. For JavaScript/TypeScript and other entrypoints, verify documentation against the actual runner and flags (for example, npm scripts in `app/package.json`); do not require Python APIs or guards.

For runnable Python files, check:

- Top-level module docstring exists and covers:
  - Brief
  - Inputs (each CLI flag should have a short purpose + expected format; env vars should explain what they control)
  - Outputs
  - Usage with the working directory explicitly stated (`python -m ...` or the established runner); a service root such as `hiap-meed/` may be required instead of the repository root
- Uses `argparse` for CLI (when runnable).
- Has `__main__` guard.
- Avoids side effects at import time.
- Logging: uses `logging` (not `print`) except intentional CLI UX.
- Imports: prefer **absolute imports**.
- Paths: prefer `pathlib.Path`.

These are audit standards to check, not a claim that existing scripts already comply. Do not execute scripts, import application modules, or call external services merely to inspect their documentation; report any verification limits.

Additionally (repo-wide): check that **every Python function and method** has a docstring.

- Trivial functions/methods: one-liner docstring is acceptable.
- Non-trivial or side-effecting functions/methods: docstring should explain inputs/outputs, side effects, and raised exceptions when non-obvious.

### 4) Produce an output report

Deliver a report with:

- **Summary**: 3–6 bullets of highest-impact issues
- **Findings** grouped by document/file
- **Fix suggestions**: concrete edits (small, scoped)
- **Optional automated fixes**:
  - Only apply if user asked you to fix; otherwise just report.
- Preserve dated reports and plans as historical evidence; distinguish their recorded results from current implementation.
- For repeated claims across documents, verify each against implementation and report any remaining inconsistencies.

## Non-goals

- Do not try to enforce style consistency beyond correctness.
- Do not rewrite large sections unless necessary for accuracy.

