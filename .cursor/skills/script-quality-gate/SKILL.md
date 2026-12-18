---
name: script-quality-gate
description: Apply when adding or modifying runnable scripts/entrypoints. Checks documentation and language-appropriate CLI, logging, and import/path conventions.
---

# script-quality-gate

Use this skill when creating or changing a runnable script / CLI entrypoint.

## When to use

- New script added anywhere in the repo
- Changes to an existing runnable script or CLI flags
- Any time documentation references a new/changed entrypoint

## Goal

Ensure runnable scripts are predictable, documented, and consistent with their service and language. This checklist prescribes requirements for changed scripts; it does not assert that every existing script already complies.

## Checklist (must pass)

### Location & packaging

- Put runnable scripts in the **intended scripts location** for this repository.
  - If the repo has an established pattern (e.g. a root entrypoint like `run_app.py` / `cli.py`), follow it.
  - Do not introduce a new script folder pattern unless necessary; prefer consistency.
- Ensure a Python code directory is a package (has `__init__.py`) when it must be importable as a module.

### Docstring (top-level, required)

For Python entrypoints, add/maintain a top-level module docstring matching this template:

```python
"""
Brief: <one-liner description>

Inputs:
- CLI args: list each `--flag` with a short “what it does” plus expected format (and defaults when non-obvious).
  - Example: `--input-dir`: Directory containing JSON outputs from the previous pipeline step.
  - Example: `--dry-run`: Validate only; skip writes.
- Files/paths: describe expected structure (file types, patterns, required subfolders).
- Env vars: list required environment variables and what they control (never include secret values).

Outputs:
- <files, stdout, DB writes, API responses, etc.>

Usage (from <explicit repository or service directory>):
- python -m <module.path> --arg1 ...
"""
```

For JavaScript/TypeScript and shell entrypoints, document the same inputs, outputs, and working directory in the appropriate top-level comment or help text. Match the actual runner in the relevant package or script. For example, `npm run benchmark:pdf -- --list` runs from `app/` via `app/package.json`; `uv run python -m scripts.cnb.run_similar_project_matching --help` runs from `climate-advisor/`.

### CLI conventions

For Python entrypoints:

- Use `argparse`.
- Provide `--help` descriptions that match README examples.
- Do work inside `main()`; avoid side effects at import time.
- Include:
  - `def parse_args() -> argparse.Namespace:`
  - `def main() -> None:`
  - `if __name__ == "__main__": ...`

For other languages, follow the existing CLI parser and entrypoint conventions for that service; Python signatures and `__main__` guards do not apply.

### Logging

- For Python, use `logging` (not `print`), except intentional CLI UX cases.
- Ensure logger setup follows the affected service’s logging conventions (do not duplicate logger setup code).

### Imports & paths

- Prefer **absolute imports**.
- For Python, prefer `pathlib.Path` for filesystem paths.

## After the checklist

- Run the `docs-after-change` inspection to ensure README/architecture references stay correct. Update documentation only where the documented contract changed; the inspection may conclude that no edit is needed.

