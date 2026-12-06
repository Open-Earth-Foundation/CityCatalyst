# Agent context benchmark evidence

This branch holds the inputs and observable results behind the context experiments reported in [CityCatalyst PR #3510](https://github.com/Open-Earth-Foundation/CityCatalyst/pull/3510).

Start with [index.csv](index.csv) for spreadsheet analysis or [index.json](index.json) for structured scores. The folders are named by experiment and trial ID. See [the targeted comparison](summary/summary.json), [its scoring corrections](summary/judgment-corrections.json), and [confirmed file reads](summary/file-exposure.csv).

| Series | Trials | Design |
| --- | ---: | --- |
| [Worktree maintenance](worktree-maintenance) | 12 | Six maintenance tasks, GPT-6.2 Sol, full instructions and a broad pruning |
| [Worktree hard](worktree-hard) | 24 | Six harder tasks, GPT-6.1 Terra and GPT-6 Luna, the same full and broadly pruned conditions |
| [Worktree targeted](worktree-targeted) | 36 | The same tasks and models, comparing full guides with a five-file candidate that removes duplicated instructions |
| [API original](api-original) | 18 | Two tasks, GPT-4.1 mini, three conditions and three replicates |
| [API targeted](api-targeted) | 12 | The two tasks repeated against the targeted pair |

Each worktree directory contains the assigned task and grading rubric, the final answer, the chronological tool record and visible updates in `events.jsonl`, and the evaluated diff and test receipts where available. API directories contain the tool record, the submitted module and test, the compiled artifact or disassembly when available, and the independent grade. An interrupted continuation has its own files and is excluded from scores. A missing patch can mean a source investigation or a run that made no changes.

Tool records reflect what was captured during execution. Some original outputs were bounded by the tool. A relative timestamp is elapsed time from the recorded start of the worktree run. API message files contain usage where the API reported it. Cache hits, fresh input, and output are recorded separately where available. A shared receipt can contain multiple subprocesses.

The public export contains tool activity and user-visible answers. It excludes private reasoning, hidden instructions, raw provider metadata, and workspace-specific identifiers. Local paths and credential-shaped values were redacted before publication. Compare the scorecards within each series. The broad pruning and targeted pruning were different interventions.
