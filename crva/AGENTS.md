# AGENTS.md

## Purpose

`crva/` holds the CRVA mock: a FastAPI service that serves the CRVA contract from fixtures. It is where the real CRVA service will live. See `README.md` to run it and `docs/CrvaServiceContract.md` for the contract.

## Conventions

- Follow `hiap/AGENTS.md` for Python conventions (FastAPI, Pydantic v2, `uv`, pytest, Black, no dead code).
- The JSON contract is camelCase. Pydantic models use the camelCase alias generator in `app/contract/base.py`; Python code stays snake_case.
- Fixtures are Riverton only. Never commit gold answer keys, PDFs or `crva-eval` reports. City results for Buenos Aires and Seattle stay in the gitignored `app/mock/fixtures/local/`.

## Contract changes

A change to `app/contract/` or to any route's request or response must regenerate `openapi.json` and `app/src/backend/crva/contract.ts` in the same commit (commands in `README.md`). A changed shape that has an example in `app/contract/examples.py` updates that example too; `tests/test_examples.py` fails otherwise. Update `docs/CrvaServiceContract.md` when endpoints, shapes or ownership change.

## Mandatory after code changes

Apply the `docs-after-change` skill before ending your turn or committing.

## Checks

```bash
uv run pytest -q
uv run black --check .
```
