# Application performance

## Reproduce the measurements

The [benchmark branch](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/perf/app-benchmarks/app/scripts/perf)
has the synthetic fixture, Chromium scenarios and [container setup](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/perf/app-benchmarks/app/scripts/perf/prodlike).
Start in a clean checkout of each revision and use the same benchmark commit for both.

```bash
git fetch origin perf/app-benchmarks
git restore --source=FETCH_HEAD --worktree -- app/scripts/perf
```

Build the release images, migrate a separate copy of the fixture for each revision
and alternate runs. The local session skips the external Identity login flow.

## Historical baseline

On 11 December 2026, five alternating rounds compared `015406976` with `f5b951fc0`
on Next.js 16.5.1, with one CPU and 2 GiB of RAM per web container.

| Median                                 |    Base | Earlier performance build |
| -------------------------------------- | ------: | ------------------------: |
| Warm API latency across 29 endpoints   | 51.5 ms |                   26.2 ms |
| Requests per second with eight clients |    11.5 |                      32.5 |
| Memory after loading every route       | 262 MiB |                   201 MiB |

Startup times overlapped. Compare memory after warming the same routes because
the new image loads route code on first use. These figures predate later fixes.
The [full report](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/178a8c394a009d9606c47f58d9fe32fc08810705/app/docs/PerformanceTuning.md)
also covers earlier experiments and the effects of jemalloc.
