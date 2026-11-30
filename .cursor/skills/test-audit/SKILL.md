---
name: test-audit
description: Evaluate new or changed CityCatalyst tests and audit existing suites for redundant or ineffective regression checks. Use for test review and scoped cleanup campaigns.
---

# Test audit

## Before writing or changing a test

1. Which observable behavior or independent contract does the test protect?
2. Which plausible bug would make the assertion fail?
3. Which part of that bug could pass the existing tests?
4. Would the test require an export, flag, or wrapper used only by tests? Look for a production caller through which the behavior can be exercised.

Trace the fixture through the real entry point. For example, to check that a module grant is scoped to a project, seed a grant for one project and request access for another. An empty grant table can produce the expected denial even when the lookup ignores the project ID.

## Audit an existing suite

Start read-only. For each candidate, compare setup, inputs, entry point, and assertions with the proposed surviving guard. Name the regression both would catch, or show why the candidate cannot catch its claimed failure. Look for duplicated calls, expectations computed by the code under test, and mocks that supply the result being asserted.

Keep independent checks of permissions, emissions calculations, migrations, and API or deployment contracts. A source check may be the cheapest way to detect drift between independently shipped components. Overlapping line coverage, similar names, and runtime alone give insufficient evidence for deletion. Investigate tests that already fail on the baseline.

## Run a cleanup campaign

Choose one owning suite. Record its passing test count and, where available, line and branch coverage for the production modules it exercises. In `app/`, run `npm run jest -- --runInBand --runTestsByPath tests/<suite>.jest.ts`. For a Python service, use its own pytest configuration and environment.

When cleanup is requested, edit in small batches between completed runs. Rerun with the same inputs and coverage scope. Report deleted checks, the surviving guard for each, and any verification gaps. If a deletion target is supplied, stop when the remaining candidates protect distinct regressions.

Adapted from the [explainx.ai guide to OpenClaw’s test-audit skill](https://explainx.ai/blog/openclaw-test-audit-skill-deleted-400k-lines-tests-2026).
