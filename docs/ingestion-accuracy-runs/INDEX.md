# PDF benchmark runs

One line per benchmark run, oldest first. Open the report for per-case numbers and regressions.

| Run (UTC) | Commit | Cases | Validated recall | Held-out recall | Est. cost | Report |
| --- | --- | --- | --- | --- | --- | --- |
| 2026-11-19 02:09 (exploratory) pipeline=precomputed:originals-v2 | `c5dec265a` | 10 | n/a | n/a | n/a | [2026-11-19-0209-c5dec265a-originals-v2](./2026-11-19-0209-c5dec265a-originals-v2/report.md) |
| 2026-11-19 02:11 (exploratory) pipeline=precomputed:originals-v2 | `c5dec265a` | 1 | n/a | n/a | n/a | [2026-11-19-0211-c5dec265a-originals-v2](./2026-11-19-0211-c5dec265a-originals-v2/report.md) |
| 2026-11-19 02:12 (exploratory) pipeline=precomputed:mistral | `c5dec265a` | 1 | n/a | n/a | $0.130 | [2026-11-19-0212-c5dec265a-mistral](./2026-11-19-0212-c5dec265a-mistral/report.md) |
| 2026-11-19 02:12 (exploratory) pipeline=precomputed:reducto | `c5dec265a` | 1 | n/a | n/a | $1.04 | [2026-11-19-0212-c5dec265a-reducto](./2026-11-19-0212-c5dec265a-reducto/report.md) |
| 2026-11-19 02:12 (exploratory) pipeline=precomputed:llamacloud | `c5dec265a` | 1 | n/a | n/a | $2.34 | [2026-11-19-0212-c5dec265a-llamacloud](./2026-11-19-0212-c5dec265a-llamacloud/report.md) |
| 2026-11-19 02:19 | `c5dec265a` | 10 | n/a | n/a | $5.43 | [2026-11-19-0219-c5dec265a](./2026-11-19-0219-c5dec265a/report.md) |
| 2026-11-19 03:36 | `c5dec265a` | 1 | n/a | n/a | $0.127 | [2026-11-19-0336-c5dec265a](./2026-11-19-0336-c5dec265a/report.md) |
| 2026-11-20 12:37 (exploratory) pipeline=precomputed:originals-v2 | `df11e0909` | 7 | n/a | n/a | n/a | [2026-11-20-1237-df11e0909-originals-v2](./2026-11-20-1237-df11e0909-originals-v2/report.md) · [MLflow](https://mlflow-dev.openearth.dev/#/experiments/12/runs/50a1fec9f068482798b0a60c7d08ce01) |
| 2026-11-20 12:40 (exploratory) pipeline=precomputed:originals-v2 | `df11e0909` | 4 | n/a | n/a | n/a | [2026-11-20-1240-df11e0909-originals-v2](./2026-11-20-1240-df11e0909-originals-v2/report.md) · [MLflow](https://mlflow-dev.openearth.dev/#/experiments/12/runs/7dba254b66ee4e2d86862469bf6bee80) |
| 2026-11-23 12:45 (exploratory) (rescore) pipeline=precomputed:originals-v2 | `9a7d361aa` | 10 | n/a | n/a | n/a | [2026-11-23-1245-9a7d361aa-originals-v2](./2026-11-23-1245-9a7d361aa-originals-v2/report.md) |
| 2026-11-23 12:45 (exploratory) (rescore) pipeline=precomputed:originals-v2 | `9a7d361aa` | 1 | n/a | n/a | n/a | [2026-11-23-1245-9a7d361aa-originals-v2-2](./2026-11-23-1245-9a7d361aa-originals-v2-2/report.md) |
| 2026-11-23 12:45 (exploratory) (rescore) pipeline=precomputed:originals-v2 | `9a7d361aa` | 7 | n/a | n/a | n/a | [2026-11-23-1245-9a7d361aa-originals-v2-3](./2026-11-23-1245-9a7d361aa-originals-v2-3/report.md) |
| 2026-11-23 12:45 (exploratory) (rescore) pipeline=precomputed:originals-v2 | `9a7d361aa` | 4 | n/a | n/a | n/a | [2026-11-23-1245-9a7d361aa-originals-v2-4](./2026-11-23-1245-9a7d361aa-originals-v2-4/report.md) |
| 2026-11-23 12:45 (rescore) | `9a7d361aa` | 10 | n/a | n/a | $5.43 | [2026-11-23-1245-9a7d361aa](./2026-11-23-1245-9a7d361aa/report.md) |
| 2026-11-23 12:46 (rescore) | `9a7d361aa` | 1 | n/a | n/a | $0.127 | [2026-11-23-1246-9a7d361aa](./2026-11-23-1246-9a7d361aa/report.md) |
| 2026-11-23 13:48 (exploratory) (rescore) pipeline=precomputed:originals-v2 | `4ce9bed03` | 4 | n/a | n/a | n/a | [2026-11-23-1348-4ce9bed03-originals-v2](./2026-11-23-1348-4ce9bed03-originals-v2/report.md) |

## Historical scope and interpretation

These are recorded November 2026 runs, not measurements of the current import implementation. Original rows and estimates are preserved. The November 19–20 reports use scorer 2; November 23 entries are local rescoring runs with scorer 3, with no new OCR or LLM calls. Their cost estimates carry over the original extraction usage, rather than representing new model spend.

`Cases` counts selected cases, not attempts. `Validated recall` and `Held-out recall` are headline row recall, not total accuracy: `n/a` means no eligible row-recall cases in that block (or no selected cases in the block), not zero recall. Consult each report for provisional recall, failed attempts, totals and scoring caveats. Unknown pipeline costs remain `n/a`.

Only Markdown reports remain in these run folders. The original `results.json` and per-attempt `extracted-values.json` artifacts are archived at the same repository-relative paths in commits [`54b066c8a`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/54b066c8acf67898fe78477b9bb2b153ee904c60/docs/ingestion-accuracy-runs) (November 19), [`1933534e3`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/1933534e38386c4fe26260f2bbd3e5325e01bb3b/docs/ingestion-accuracy-runs) (November 20), and [`80faf7ebd`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/80faf7ebd8a7f9f45297265b1f81a1cbd7931da4/docs/ingestion-accuracy-runs) (November 23).

Study context: [external pipelines](external-pipelines-2026-11-19.md), [CC-1311 import comparison](cc-1311-rescore-2026-11-20.md), and [scorer 3 comparison](subsector-scoring-rescore-2026-11-23.md).
