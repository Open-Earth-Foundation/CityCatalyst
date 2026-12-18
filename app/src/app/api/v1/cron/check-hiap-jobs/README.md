# HIAP Cron Job - Check and Continue Processing

This cron job endpoint checks the status of pending HIAP prioritization jobs and starts new batches when ready.

**Schedule:** Runs every five minutes. Development and production use
`k8s/cc-check-hiap-jobs.yml`; the test deployment uses
`k8s/test/cc-test-check-hiap-jobs.yml` so it targets the `cc-test-web` service.

---

## Table of Contents

- [Overview](#overview)
- [How It Works](#how-it-works)
- [Logs](#logs)
- [Monitoring](#monitoring)
- [Security](#security)

---

## Overview

**Purpose:**

- Check PENDING jobs for completion
- Save results when jobs finish
- Start the next batch for a project when one of its jobs finishes, and one queued batch when no job was pending

NativeInputCatalog reconciliation is handled by the isolated
`hiap-catalog-backfill` command and manual Kubernetes Job. The runner covers
legacy HIAP rankings/action plans and completed HIAP-MEED rankings with
bounded, resumable pages. It is not part of this polling endpoint.

**Not serialized:** the completion path starts the next batch for each finished job's project without checking other pending work, and the admin POST starts a first batch without checking either. Several bulk jobs can therefore be pending at once, and queued projects are not served in strict FIFO order. `concurrencyPolicy: Forbid` only stops overlapping runs of this CronJob.

---

## How It Works

Every five minutes, this cron does 2 main steps:

### Step 1: Check PENDING Jobs

```
Query database for rankings with status = PENDING
For each distinct (jobId, type), using is_bulk to select the checker:
  → Call HIAP API: /prioritizer/v1/check_prioritization_progress/{taskId}
  → If "pending": Do nothing, check again on the next run
  → If "completed": Save results → PENDING → SUCCESS
  → If "failed": Mark as FAILURE with error message
  → If error (404, timeout, etc): Mark as FAILURE to unblock queue
```

**Critical:** When HIAP API throws an error (404 Task Not Found, timeout, etc.),
the cron job marks all PENDING rankings with that jobId as FAILURE. This prevents
stuck jobs from blocking the entire queue indefinitely.

### Step 2: Continue Batches

```
When a checker returns a terminal result (success or reported failure):
  → Attempt the next batch for that job’s project and action type immediately

If the INITIAL pending-job query was empty:
  → Find ONE project/action type with TO_DO rankings (oldest created ranking first)
  → Start ONE batch (up to 100 rankings: TO_DO → PENDING)
  → Send to HIAP API

If the INITIAL query contained pending jobs:
  → Skip the oldest-project fallback, even if checking marked them FAILURE
```

Result-fetch errors containing `409` leave the job pending for a later run. Other thrown check/processing errors attempt to mark still-PENDING rankings for the job ID FAILURE. The error path does not immediately start another batch. Within a batch, rankings are selected by ID, not creation time.

### Response Metrics

```json
{
  "checkedJobs": 2,
  "completedJobs": 1,
  "startedBatches": 1,
  "durationMs": 1250
}
```

---

`checkedJobs` counts initial distinct job/type query results. `completedJobs` includes reported failures and successful error-to-FAILURE updates; it does not count only successful rankings. The response below is illustrative.

## Logs

### Healthy Execution

Illustrative web application logs (messages depend on the execution path):

```jsonl
{"level":"info","msg":"🔄 Cron job STARTED: Checking HIAP jobs"}
{"level":"info","pendingJobCount":1,"msg":"Found pending HIAP jobs"}
{"level":"info","jobId":"abc123","status":"completed","msg":"Checked bulk job status"}
{"level":"info","jobId":"abc123","msg":"Bulk action ranking job completed successfully"}
{"level":"info","projectId":"...","batchSize":100,"taskId":"def456","msg":"Started next batch"}
{"level":"info","checkedJobs":1,"completedJobs":1,"startedBatches":1,"durationMs":1245,"msg":"✅ Cron job FINISHED successfully"}
```

**Key markers:**

- ✅ `🔄 Cron job STARTED` - Job execution began
- ✅ `✅ Cron job FINISHED successfully` - Job completed normally
- ✅ `durationMs: 1245` - Execution time; no measured normal threshold is established here

### Warning Signs

```text
// ❌ Database not initialized
{"level":"error","msg":"Database not initialized"}
{"level":"error","msg":"❌ Cron job FINISHED with error"}

// ❌ HIAP API issues
{"level":"error","error":"connect ETIMEDOUT","msg":"Error checking/processing HIAP job"}

// ❌ Long execution time
{"durationMs":58000,...}  // Inspect web logs for the cause
```

The curl container logs invocation and the HTTP response; START/FINISH messages come from the web application. Authentication failures occur before START. Missing application messages alone do not prove that the schedule stopped.

---

## Monitoring

### Quick Health Check (30 seconds)

```bash
# 1. Is cron running? (LAST SCHEDULE should be < 5 minutes ago)
kubectl get cronjob citycatalyst-check-hiap-jobs

# 2. Recent jobs succeeding? (COMPLETIONS should be 1/1)
kubectl get jobs | grep check-hiap | head -5

# 3. Review curl-container responses; inspect web pod logs separately
kubectl logs -l job=check-hiap-jobs --tail=20
```

**Expected output:**

```
... "🔄 Cron job STARTED: Checking HIAP jobs"
... "✅ Cron job FINISHED successfully"
... "🔄 Cron job STARTED: Checking HIAP jobs"
... "✅ Cron job FINISHED successfully"
```

Inspect web pod logs separately for START/FINISH messages and per-job errors. The pod label `job=check-hiap-jobs` covers both development/production and test manifests; it is not a label on Job metadata. For a single run, use `kubectl logs job/<actual-generated-job-name>`.

---

### Kubernetes Checks

#### 1. CronJob Status

```bash
kubectl get cronjobs citycatalyst-check-hiap-jobs
```

**Expected output:**

```
NAME                          SCHEDULE      SUSPEND   ACTIVE   LAST SCHEDULE   AGE
citycatalyst-check-hiap-jobs  */5 * * * *   False     0        42s             5d
```

**What to check:**

- ✅ `SUSPEND: False` - CronJob is active
- ✅ `LAST SCHEDULE: <5 minutes ago` - Recently executed
- ❌ `SUSPEND: True` - CronJob is paused!
- ❌ `LAST SCHEDULE: -` - Never ran!
- ❌ `LAST SCHEDULE: 15m ago` - Hasn't run in 15 minutes!

#### 2. Recent Executions

```bash
# List recent job runs
kubectl get jobs | grep check-hiap

# With more detail
kubectl get jobs --sort-by=.metadata.creationTimestamp | tail -10
```

**Expected output:**

```
NAME                                    COMPLETIONS   DURATION   AGE
citycatalyst-check-hiap-jobs-28934710   1/1          5s         2m
citycatalyst-check-hiap-jobs-28934709   1/1          4s         3m
```

**What to check:**

- ✅ `COMPLETIONS: 1/1` - Job succeeded
- ✅ `DURATION` - Compare with observed workload and application logs
- ❌ `COMPLETIONS: 0/1` - Job failed or still running
- ❌ Unexpected duration - Investigate application logs

---

## Daily Monitoring Checklist

### 30-Second Health Check

```bash
# 1. Cron running? (LAST SCHEDULE < 5 minutes ago)
kubectl get cronjob citycatalyst-check-hiap-jobs

# 2. Recent jobs succeeding? (COMPLETIONS: 1/1)
kubectl get jobs | grep check-hiap | head -3

# 3. Review curl-container responses
kubectl logs -l job=check-hiap-jobs --tail=20
```

Successful Kubernetes Jobs establish successful HTTP invocation. Per-job failures can still return HTTP 200; inspect ranking statuses and web logs.

Inspect authentication, database, HIAP status and batch-start errors in the appropriate logs.

---

## Security

Callers must send `Authorization: Bearer <CC_CRON_JOB_API_KEY>`. Both CronJob scripts reject an empty environment value; deployment workflows inject it into the CronJob and web deployment. Every environment must configure a nonempty `CC_CRON_JOB_API_KEY`, and the handler must reject any request whose Bearer token is empty or does not match it.

`k8s/cc-ingress.yml` declares an NGINX deny rule for `/api/v1/cron/`, so the endpoint is reached through the internal service, not the public ingress.

## Related Documentation

- **API Documentation**: [../../admin/bulk-hiap-prioritization/route.md](../../admin/bulk-hiap-prioritization/route.md) - Failure behaviour, scheduling, ingress and catalog repair
- **Kubernetes Config**: `k8s/cc-check-hiap-jobs.yml` - CronJob definition
- **Test Kubernetes Config**: `k8s/test/cc-test-check-hiap-jobs.yml` - Test CronJob targeting `cc-test-web`
- **Ingress Security**: `k8s/cc-ingress.yml` - Network-level protection
- **Tests**: `app/tests/api/bulk-hiap-prioritization.jest.ts` - Integration tests
