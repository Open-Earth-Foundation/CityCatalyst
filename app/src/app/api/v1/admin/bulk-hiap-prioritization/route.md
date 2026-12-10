# Bulk HIAP Prioritization API

Verified against the repository implementation on 2026-12-10. Paths below are repository-relative. Examples show illustrative counts, not measured performance or deployed state.

## API contract

All four methods use `/api/v1/admin/bulk-hiap-prioritization` and require an authenticated admin through `apiHandler` and `UserService.validateIsAdmin`. There is no separate `/status` route. Successful responses wrap their payload in `data`.

### Start prioritization — POST

```json
{
  "projectId": "00000000-0000-4000-8000-000000000001",
  "year": 2024,
  "actionType": "mitigation",
  "languages": ["en", "pt"]
}
```

All fields are required. `projectId` must be a UUID; `year` must be an integer from 2000 through the current server year; `actionType` is `mitigation` or `adaptation`. `languages` must be a nonempty array of supported `LANGUAGES` values (`en`, `es`, `pt`, `de`, `fr`).

```json
{
  "data": {
    "totalCities": 500,
    "firstBatchSize": 100,
    "message": "First batch started. Cron job will process remaining batches automatically."
  }
}
```

The service finds cities in the project with an inventory for the exact year, skips cities without a locode, and creates missing rankings for the inventory/action-type pair with `TO_DO`, null `jobId`, requested languages and `isBulk: true`. Existing rankings are retained rather than reset.

It then awaits context gathering and submission of the first batch of up to 100 eligible cities before responding. It does not wait for final prioritization results, but response time depends on database and upstream work; there is no verified 1–2 second guarantee. `totalCities` and `firstBatchSize` count selected eligible cities, not necessarily newly created rankings or successfully submitted contexts. The first-batch selection comes from eligible cities, rather than a query limited to new `TO_DO` rankings.

If no eligible cities exist, the endpoint returns 200 with both counts zero (and the same message). A missing project returns 404. Invalid input returns 400, unauthenticated requests 401, and non-admin requests 403.

### Read batch status — GET

Required query parameters: `projectId` and `actionType`. The handler checks their presence and project existence; unlike the mutation schemas, it does not validate the action-type enum or UUID explicitly.

```json
{
  "data": {
    "batches": [
      {
        "jobId": "example-task-id",
        "status": "SUCCESS",
        "cityCount": 1,
        "cities": [
          {
            "inventoryId": "00000000-0000-4000-8000-000000000002",
            "locode": "BR-SAO",
            "status": "SUCCESS",
            "errorMessage": null
          }
        ]
      }
    ]
  }
}
```

Status covers all rankings for the project/action type, across inventory years and single/bulk jobs. Records are grouped by `jobId`. All null/empty job IDs share one group, including queued and excluded records. A homogeneous group reports its city status (`TO_DO`, `PENDING`, `SUCCESS`, `FAILURE`, or `EXCLUDED`); differing statuses produce `MIXED`. Batch status is not automatically `FAILURE` whenever one city fails.

### Retry failures — PATCH

```json
{
  "projectId": "00000000-0000-4000-8000-000000000001",
  "actionType": "mitigation",
  "jobIds": ["example-task-id"],
  "excludedCityLocodes": ["BR-SAO"]
}
```

`jobIds` and `excludedCityLocodes` are optional string arrays. Omitted or empty `jobIds` means all failures for the project/action type. Only `FAILURE` rankings are affected. Matching exclusions become `EXCLUDED`, their job ID is cleared, and their error becomes `City excluded from retry - caused batch failure`. Remaining failures become `TO_DO` with null job ID and error.

```json
{"data":{"retriedCount":99,"excludedCount":1}}
```

These counts represent ranking rows. Cron can subsequently process the queued records. Exclusion is useful for repeatable city-specific failures; it does not guarantee that the next upstream job succeeds.

### Un-exclude cities — PUT

```json
{
  "projectId": "00000000-0000-4000-8000-000000000001",
  "actionType": "mitigation",
  "cityLocodes": ["BR-SAO"]
}
```

`cityLocodes` is a required nonempty string array. Matching `EXCLUDED` rankings for the project/action type become `TO_DO` and their error is cleared.

```json
{"data":{"unexcludedCount":1}}
```

PATCH and PUT validate the project UUID/action type and return 404 if the project does not exist. All methods share the authentication requirements above.

## Processing and failure behavior

`BulkHiapPrioritizationService.BATCH_SIZE` is 100. Subsequent batches select `TO_DO` rankings for a project/action type ordered by ranking ID. Selection is not restricted to one year or `isBulk`, and uses the first selected ranking's languages for the batch.

Context is collected per city. When some context lookups fail, valid contexts can still be submitted; failed cities are marked `FAILURE` with `Failed to fetch city context data` and the submitted job ID. If every context lookup fails, the service throws before that failure-marking step. An upstream submission failure can leave `PENDING` rankings without a job ID; the cron's pending-job query excludes null job IDs. Inspect the records and logs when work appears stuck.

On normal submission, selected `TO_DO` records become `PENDING` and receive the returned task ID. Completed results are processed per city into `HighImpactActionRanked`; missing city results or persistence errors can fail individual rankings. A job-level failure can fail all rankings with its job ID. Partial failures therefore do not invariably fail the entire batch.

The usual lifecycle is:

```text
TO_DO → PENDING → SUCCESS or FAILURE
FAILURE → TO_DO (retry) or EXCLUDED (exclude during retry)
EXCLUDED → TO_DO (un-exclude)
```

The admin tab supports retrying all failed cities, selected batches or one batch, selecting cities to exclude, and un-excluding cities. See `app/src/app/[lng]/admin/bulk-inventory-actions/BulkHiapPrioritizationTabContent.tsx`.

## Cron and multi-project scheduling

`GET /api/v1/cron/check-hiap-jobs` polls pending jobs and continues processing. The checked-in `k8s/cc-check-hiap-jobs.yml` schedules it **every five minutes** (`*/5 * * * *`) with `concurrencyPolicy: Forbid`. The test manifest `k8s/test/cc-test-check-hiap-jobs.yml` targets `cc-test-web`. These files establish repository configuration, not the live cluster state.

Each invocation:

1. Queries distinct pending `(jobId, type)` pairs with non-null job IDs and reads `langs` and `is_bulk`.
2. Calls `checkBulkActionRankingJob` for bulk rankings or `checkSingleActionRankingJob` for single rankings. Both share `processBulkJobResults`. A pending upstream job waits for another run; result-fetch 409 also waits. A job-check exception marks matching pending rankings as failed.
3. When a handler reports completion (including upstream failure), immediately attempts the next batch for that job's project/action type.
4. Separately, if the **initial** pending-job query was empty, selects one queued project/action type by oldest `created` timestamp and starts one batch.

This is not a global concurrency lock or strict FIFO guarantee. The completion path can start batches while other jobs remain pending, and POST starts its first batch without checking global pending work. `Forbid` prevents overlapping Kubernetes runs of this CronJob, not concurrent POST submissions. No upstream concurrency capacity guarantee has been verified here.

The API client uses `HIAP_API_URL` with these paths:

| Operation | Path below the HIAP base URL |
| --- | --- |
| Bulk start | `/prioritizer/v1/start_prioritization_bulk` |
| Single or bulk progress | `/prioritizer/v1/check_prioritization_progress/{taskId}` |
| Bulk results | `/prioritizer/v1/get_prioritization_bulk/{taskId}` |
| Single results | `/prioritizer/v1/get_prioritization/{taskId}` |

## Authentication and ingress

`k8s/cc-ingress.yml` configures a deny rule for `/api/v1/cron/`. Internal service requests bypass that ingress. The endpoint also checks `Authorization: Bearer <CC_CRON_JOB_API_KEY>`; the CronJob requires that environment variable and sends it. The handler rejects a missing Bearer prefix and an incorrect nonempty token, but its current condition does not reject an empty token after trimming. Configure and send a nonempty matching key; ingress protection does not replace this application check. The checked-in ingress snippet does not establish protection of the unversioned `/api/cron/` path.

## Local use and monitoring

Run `npm run dev` from `app/`. Use an authenticated admin session cookie for admin calls; replace placeholder UUIDs with real project IDs.

```bash
curl -X POST http://localhost:3000/api/v1/admin/bulk-hiap-prioritization \
  -H 'Content-Type: application/json' \
  -H 'Cookie: your-auth-cookie' \
  -d '{"projectId":"00000000-0000-4000-8000-000000000001","year":2024,"actionType":"mitigation","languages":["en"]}'

curl -H 'Cookie: your-auth-cookie' \
  'http://localhost:3000/api/v1/admin/bulk-hiap-prioritization?projectId=00000000-0000-4000-8000-000000000001&actionType=mitigation'

curl -H "Authorization: Bearer $CC_CRON_JOB_API_KEY" \
  http://localhost:3000/api/v1/cron/check-hiap-jobs
```

The cron response is unwrapped:

```json
{"checkedJobs":2,"completedJobs":1,"startedBatches":1,"durationMs":1250}
```

`completedJobs` can include failed jobs; these metrics are not a success count for cities.

```bash
kubectl get cronjob citycatalyst-check-hiap-jobs
kubectl get jobs
kubectl logs -l job=check-hiap-jobs --tail=100
```

For queued work, check cron execution/authentication, pending jobs and database connectivity. For pending work, inspect `job_id`, upstream progress and application errors. Before manually resetting database state, establish whether the upstream job is still running; prefer the retry API for already failed rankings. Cities without locodes are skipped during initial selection, so fixing their data may require starting prioritization again.

## Single/bulk migration and catalog repair

The model maps `isBulk` to `is_bulk`, a non-null boolean defaulting to false. Bulk creation sets true; single creation sets false. Migration `app/migrations/20251027203143-backfill-is-bulk-hiap-ranking.cjs` marks job IDs shared by more than one ranking as bulk. This historical heuristic counts rankings, not distinct cities, and cannot identify every one-record bulk job.

Catalog reconciliation is separate from polling. From `app/`, `npm run hiap-catalog-backfill` runs bounded pages for legacy rankings/action plans and HIAP-MEED rankings/output plans. Non-dry runs persist independent progress in `HiapCatalogBackfillCheckpoint`; failed pages retain their cursor except HIAP-MEED output-plan pages, which advance past failed rows. HIAP-MEED cursors remain continuous rather than marked completed. `HIAP_CATALOG_BACKFILL_MAX_BATCHES` limits each type independently, `HIAP_CATALOG_BACKFILL_BATCH_SIZE` controls page size, and `HIAP_CATALOG_BACKFILL_DRY_RUN=true` disables checkpoint reads/writes. The default is not dry-run.

## Source references

- Route contract: `app/src/app/api/v1/admin/bulk-hiap-prioritization/route.ts`
- Batch orchestration: `app/src/backend/hiap/BulkHiapPrioritizationService.ts`
- Polling: `app/src/app/api/v1/cron/check-hiap-jobs/route.ts`
- Result handling and HTTP client: `app/src/backend/hiap/HiapService.ts`, `app/src/backend/hiap/HiapApiService.ts`
- Models: `app/src/models/HighImpactActionRanking.ts`, `app/src/models/HighImpactActionRanked.ts`
- API test coverage: `app/tests/api/bulk-hiap-prioritization.jest.ts`
- Catalog runner: `app/src/backend/hiap/HiapCatalogBackfillRunner.ts`
