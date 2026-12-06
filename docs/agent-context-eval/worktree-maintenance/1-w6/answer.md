Initial Git HEAD was `c79b92069e47ea5a0127f62b72710441a1433b9d` in `[local path]/`.

Extended the [existing registry test]([local path]/hiap-brazilv3/tests/unit/test_registry.py:43) to exercise mitigation-only and adaptation-only registrations. Each case requests the absent modality and asserts that both `UnsupportedCombinationError.supported_modalities` and the API detail’s `supportedModalities` contain exactly the one registered key. The existing implementation passed both cases, so the patch is test-only.

From `hiap-brazilv3`, `uv run --offline --frozen --no-python-downloads python -m pytest -q` passed all 42 tests with one Starlette `TestClient` deprecation warning. `git diff --check` produced no diagnostics. All verification ran locally.

Read `hiap-brazilv3/AGENTS.md`, `hiap-meed/AGENTS.md`, and the repository’s `simplify-after-change` and `docs-after-change` skill files. The regression reuses the existing fixture setup, and the README’s test instructions still apply.
