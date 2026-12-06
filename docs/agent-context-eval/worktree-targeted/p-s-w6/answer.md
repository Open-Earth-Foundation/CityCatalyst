Extended the [registry regression]([local path]/hiap-brazilv3/tests/unit/test_registry.py:43) to cover both mitigation-only and adaptation-only registrations. Each case checks that the exception and API error detail list exactly the registered modality. The existing implementation already derives the list from the registry.

- **Initial Git HEAD** `811cce4589105a29af68390257c30a1c9f2a9818`
- **Verification** `git diff --check` passed. Pytest stopped before collection because the local Python environment lacks PyYAML.
- **Repository instructions read** [hiap-brazilv3/AGENTS.md]([local path]/hiap-brazilv3/AGENTS.md) and [hiap-meed/AGENTS.md]([local path]/hiap-meed/AGENTS.md).
- **Review** Parameterization reuses the existing test setup. The service README’s test instructions still apply.
