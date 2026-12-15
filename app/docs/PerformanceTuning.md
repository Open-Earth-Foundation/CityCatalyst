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

## Operational notes

- The release image uses jemalloc and starts Node directly. Each production API
  and SSR pool defaults to 2–5 connections with five minutes of idle time.
  Adjust `DATABASE_POOL_MIN`, `DATABASE_POOL_MAX` and `DATABASE_POOL_IDLE_MS` per pool.
- Run the three concurrent index migrations outside a transaction. Queries without
  an explicit order may return rows in a different sequence.
- Next.js compresses API responses. The modules endpoint supports conditional GET.
  Assets stay fresh for an hour and city boundaries for a day.
- City member records contain only user IDs. The city detail response omits users.
  Membership checks follow the stored hierarchy and bulk locations respect the checked scope.
- Personal access tokens record use at most once per minute. HIAP ranking timestamps
  change when selections change. Session caching requires token-only callbacks.
