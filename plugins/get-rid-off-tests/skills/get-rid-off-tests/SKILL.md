---
name: get-rid-off-tests
description: Audit a requested test scope case by case with sequential read-only subagents, identify redundant or ineffective regression checks, and produce a resumable report.
---

# Get Rid Off Tests

Use the repository root as the working directory. Audit the requested scope, or all configured test suites when the request says all tests or gives no narrower scope. Keep source and tests read-only during this workflow. Save audit artifacts in a dedicated directory under the user's requested destination, or in a temporary directory if none was specified. Tell the user the path so they can resume.

## Build the queue

Read [collection examples](collection.md). Collect cases with the owning runners without running test bodies. Check for separate configs, feature flags, omitted suites, and collection failures. Record unresolved gaps in the queue. Never claim full coverage for a scope with gaps.

Run the bundled `scripts/audit_queue.py` from this skill's directory by absolute path using Python 3.10 or later. Use `init` once per scope, then `next` to read the next ordered batch. Reuse an existing queue only for the same source revision, worktree contents and test configuration. If these changed, start a fresh queue for the new snapshot.

## Review each batch

Start one foreground subagent for the current batch and wait for its result before starting another. In Claude Code use the bundled `get-rid-off-tests:test-auditor` Agent. In Codex use a native subagent with read-only audit instructions. If delegation is unavailable or the subagent fails, keep the current batch pending and report the blocker.

Send the subagent the cases in queue order, the repository path, and the four questions below. The subagent may inspect other tests and production code for evidence. It must leave the repository and queue untouched.

1. **Behavior**. What observable behavior, invariant or independent contract does this test protect?
2. **Regression**. What plausible product regression makes an assertion fail for the intended reason?
3. **Existing coverage**. Which surviving test detects the same regression at the relevant boundary? Which behavior is unique?
4. **Production seam**. Does the test require an export, flag or wrapper without a production caller? Name the seam or the production entry point.

Check setup, inputs, mocks, the code actually exercised and assertions. Keep independently checked API, security, permission, migration, platform, deployment and domain contracts. Static checks and slow tests can enforce contracts. Treat identical line coverage and similar case names as leads. Investigate baseline failures and negative controls that pass for an unrelated reason. Keep runtime `skip`, `todo` and setup status visible in findings.

Ask for a JSON array with one object per case, in exact queue order. Each object needs `id`, `verdict` (`keep`, `remove-candidate` or `investigate`), and non-empty strings `behavior`, `regression`, `existing_coverage` and `production_seam`. Cite repository-relative `path:line` evidence in the answers. Supply `retained_ids` for alternative guards present in the queue. For a redundant candidate with an out-of-scope guard, cite the guard's file, line and case name in `existing_coverage`. For an ineffective candidate, explain the specific defect that prevents it from catching its claimed regression.

Validate findings for the current batch and resolve cited in-scope guards against the queue's case list. Save the array to a results file and use `record` with the same batch size to checkpoint it. Fix missing or invalid results before advancing. Repeat until `next` has no cases. Use `report` for counts, findings, gaps, conflicts and merge groups.

A candidate whose listed guard is also a candidate is not safe to delete on its own. When candidates name each other as guards, they check the same behavior twice, and a second copy adds nothing: if the behavior breaks, both fail together. `report` lists these as `merge_groups`. Recommend consolidating each group into one test, usually table-driven when only inputs or roles differ, that keeps every distinct assertion from its members, then deleting the rest. Never recommend deleting every member of a group. Keep any other candidate whose guard is unconfirmed (for example `investigate`) pending until that guard is decided.

Adapted from [explainx.ai's guide to OpenClaw's test-audit skill](https://explainx.ai/blog/openclaw-test-audit-skill-deleted-400k-lines-tests-2026).
