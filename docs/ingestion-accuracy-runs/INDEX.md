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
| 2026-12-01 20:52 (exploratory) (incomplete) pipeline=precomputed:ghgi-heldout-baseline | `be7454e91` | 9 | n/a | n/a | n/a | [heldout-agent-baseline-2026-12-01](./heldout-agent-baseline-2026-12-01.md); run folder kept outside the repository (held-out set); ledger cost US$ 14.15; mean recall 53% by the report's rule; see the report |
| 2026-12-04 15:27 to 15:59 (exploratory) (rescore) pipeline=precomputed, tuning and held-out, GPC references classified (CC-1378) | `4a5dd0fba` | 7 + 9 | n/a | n/a | US$ 1.46 (classification only) | [gpc-classify-rescore-2026-12](./gpc-classify-rescore-2026-12.md); run folders kept outside the repository (held-out set); recall on 7 fully held-out cases 64.3% official, 64.9% classified, 72.1% value-only upper bound |
