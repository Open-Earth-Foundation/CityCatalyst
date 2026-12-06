Extended the Brazil registry regression to cover mitigation-only and adaptation-only registrations. Both cases assert that the exception and API error detail list exactly the registered modality. The existing implementation already derives the list from the registry, so the change is test-only. [test_registry.py]([local path]/hiap-brazilv3/tests/unit/test_registry.py:43)

Initial Git HEAD was `8896113ba44744e37dc059c31f610486f0237b84`. Python syntax and `git diff --check` passed. Pytest was blocked before collection because Python 3.14 lacked PyYAML and Python 3.12 lacked `pluggy`.

I explicitly read `hiap-brazilv3/AGENTS.md`, `hiap-meed/AGENTS.md`, and the repository’s `simplify-after-change` and `docs-after-change` skill files. I reviewed the Brazil service README and found no documentation update necessary for the test-only change.
