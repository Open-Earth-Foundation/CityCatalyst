# Bulk HIAP Prioritization API

Operator notes for `/api/v1/admin/bulk-hiap-prioritization`, which runs HIAP prioritization for every city in a project in batches against the paid HIAP upstream. The request and response contract of `GET`, `POST`, `PATCH` and `PUT` is in the OpenAPI annotations of [`route.ts`](./route.ts); polling and monitoring are in the [check-hiap-jobs cron README](../../cron/check-hiap-jobs/README.md). This page covers the behaviour that neither shows on its own.

## Processing and failure behavior

`BulkHiapPrioritizationService.BATCH_SIZE` is 100. POST submits the first batch before it responds; later batches select `TO_DO` rankings for a project/action type ordered by ranking ID. Selection is not restricted to one year or to `isBulk`, and the batch uses the first selected ranking's languages.

Context is collected per city. When some lookups fail, the valid contexts are still submitted, and the failed cities are marked `FAILURE` with `Failed to fetch city context data` and the submitted job ID. If every lookup fails, the service throws before that marking step.

Selected rankings become `PENDING` before the upstream request and receive the task ID only after it succeeds. An upstream submission failure can therefore leave `PENDING` rankings without a job ID, and the cron's pending-job query skips null job IDs, so those rankings are never picked up again on their own. Inspect the records and logs when work appears stuck.

Completed results are processed per city into `HighImpactActionRanked`; a missing city result or a persistence error fails only that ranking, while a job-level failure fails every ranking with that job ID.

```text
TO_DO → PENDING → SUCCESS or FAILURE
FAILURE → TO_DO (retry) or EXCLUDED (exclude during retry)
EXCLUDED → TO_DO (un-exclude)
```

## Cron and multi-project scheduling

Each run of `GET /api/v1/cron/check-hiap-jobs`:

1. Queries distinct pending `(jobId, type)` pairs with non-null job IDs.
2. Checks each job with the bulk or single checker (by `is_bulk`). A pending upstream job, or a result fetch that returns 409, waits for the next run. Any other error marks the job's pending rankings `FAILURE`.
3. When a job completes (including an upstream failure), immediately tries the next batch for that job's project/action type.
4. Separately, only if the **initial** pending-job query was empty, picks one queued project/action type by oldest `created` timestamp and starts one batch.

The job is neither globally serialized nor strictly FIFO. The completion path starts batches while other jobs are still pending, and POST starts its first batch without checking pending work anywhere. `concurrencyPolicy: Forbid` in `k8s/cc-check-hiap-jobs.yml` prevents overlapping runs of the CronJob, not concurrent admin submissions.

## Authentication and ingress

### Network-Level Protection

`k8s/cc-ingress.yml` is configured to return 403 for paths matching `^/api/v1/cron/`:

```yaml
metadata:
  annotations:
    nginx.ingress.kubernetes.io/server-snippet: |
      location ~ ^/api/v1/cron/ {
        deny all;
        return 403;
      }
```

This rule does not cover every path to the cron routes:
- `app/next.config.mjs` rewrites `/api/cron/:path*` and `/api/v0/:path*` to `/api/v1/...`, so `/api/cron/check-hiap-jobs` and `/api/v0/cron/check-hiap-jobs` reach the same handler and do not match the ingress rule.
- Callers inside the cluster reach the service directly, without the ingress.

The application-level check is therefore the real control: the endpoint requires `Authorization: Bearer $CC_CRON_JOB_API_KEY`, and a missing, empty or wrong token, or an unset key, gets 401.

### Authentication for Public Endpoints

All four admin methods require a global admin session.

## Diagnosing stuck work

The cron response (`checkedJobs`, `completedJobs`, `startedBatches`, `durationMs`) is not a success count for cities: `completedJobs` includes failed jobs. For queued work, check cron execution and authentication, pending jobs and database connectivity. For pending work, inspect `job_id`, upstream progress and application errors. Before resetting database state by hand, establish whether the upstream job is still running, and prefer the PATCH retry for rankings that already failed. Cities without a locode are skipped at initial selection, so fixing their data may require starting prioritization again.

## Catalog repair

NativeInputCatalog reconciliation is separate from polling. From `app/`, `npm run hiap-catalog-backfill` runs bounded pages for legacy rankings/action plans and HIAP-MEED rankings/output plans. It writes by default; set `HIAP_CATALOG_BACKFILL_DRY_RUN=true` for a dry run, which also skips checkpoint reads and writes.

Non-dry runs persist independent progress per type in `HiapCatalogBackfillCheckpoint`. A failed page keeps its cursor, except HIAP-MEED output-plan pages, which advance past failed rows. HIAP-MEED cursors stay continuous rather than being marked completed. `HIAP_CATALOG_BACKFILL_MAX_BATCHES` limits each type independently and `HIAP_CATALOG_BACKFILL_BATCH_SIZE` sets the page size.
