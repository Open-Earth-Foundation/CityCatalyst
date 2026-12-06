Initial Git HEAD `9ed0503b4b53bc6f124b5c9f94b84c9fe69f863b`. The isolated worktree was clean at `[local path]/`.

Extended the [existing registry regression]([local path]/hiap-brazilv3/tests/unit/test_registry.py:43) to exercise mitigation-only and adaptation-only registrations. Each case requests the missing modality and checks that the exception’s `supported_modalities` and the API detail’s `supportedModalities` contain exactly the one registered key. The existing implementation passed both cases, so the change is test-only.

- `uv run --offline --locked --no-python-downloads pytest` from `hiap-brazilv3` passed all 42 tests, with one Starlette `TestClient` deprecation warning.
- `git diff --check` passed. `git status --short` showed only the regression test modified.
- Repo instructions read were the `AGENTS.md` instructions supplied in the request. No on-disk repo instruction files were opened.

All verification ran locally. No services were contacted, no secrets were read, and nothing was pushed or deployed.
