# Application performance

[Measurements and reproduction steps](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/perf/app-benchmarks/app/scripts/perf/Measurements.md)

## Operational notes

- The release image uses jemalloc and starts Node directly. Each production API
  and SSR pool defaults to 2–5 connections with five minutes of idle time.
  Adjust `DATABASE_POOL_MIN`, `DATABASE_POOL_MAX` and `DATABASE_POOL_IDLE_MS` per pool.
- Run the three concurrent index migrations outside a transaction. Queries without
  an explicit order may return rows in a different sequence.
- Next.js compresses API responses. The modules endpoint supports conditional GET.
  Assets stay fresh for an hour and city boundaries for a day.
- City member records contain only user IDs. The city detail response omits users.
- Personal access tokens record use at most once per minute. HIAP ranking timestamps
  change when selections change. Session caching requires token-only callbacks.
