# CC-752 load-test evidence

Fill the fixed-build column from the generated `evidence.json`, k6 summary,
and pod memory samples after an approved staging/prod-like run. Do not present
the incident observations as a controlled baseline: the Slack report provides
the failure symptoms, not a repeatable benchmark. Incident statements below are
reported historical observations; verify them against the original incident source
when publishing results. This template does not establish a measured result.

| Metric | v1.25.2 incident observation | Fixed build measured result | Acceptance signal | Evidence |
|---|---|---|---|---|
| HIAP cron HTTP 5xx | Intermittent `502` responses during cron execution | `TBD` | `hiap_cron_5xx = 0` | k6 summary |
| Request error rate | Not measured as a controlled rate | `TBD` | `http_req_failed < 1%` and `hiap_cron_errors < 1%` | k6 summary |
| Request latency | Not available from incident | `TBD` | `http_req_duration` p95 `< 2 s`, p99 `< 5 s`; `hiap_cron_duration` p95 `< 2 s` | k6 summary (both trends measure client request duration, not response `durationMs`) |
| V8 heap failure | Both Web replicas reached the ~1 GB V8 heap limit | `TBD` | No fatal heap error | Web logs |
| Web pod restart delta | Both replicas repeatedly restarted | `TBD` | `0` during run | `pods-before.json` / `pods-after.json` |
| Web pod memory | Not available as a controlled time series | `TBD` | Stable; no upward runaway | `pod-memory-samples.txt` |
| Polling response contract | Backfill counters were present before the fix | `TBD` | HTTP 200; numeric `checkedJobs`, `completedJobs`, `startedBatches`, `durationMs`; no `catalogBackfilled` or `actionPlansBackfilled`; `hiap_cron_unexpected_payload = 0` | k6 checks and summary |
| Backfill execution path | Ran inside the Web process | `TBD` (code provides an isolated command/Job) | Job directly invokes `npm run hiap-catalog-backfill`, rather than the Web cron endpoint | `app/scripts/hiap-catalog-backfill.ts`, `k8s/prod/cc-hiap-catalog-backfill-manual.yml`, deployed Job manifest/logs |

The manual Job manifest defaults to dry-run; record whether the observed Job
performed repairs. The cron still saves job results and starts batches; the
polling-only contract means catalog reconciliation is excluded.

`collect-hiap-cron-evidence.ps1` writes k6 output, pod snapshots, memory samples,
and `evidence.json`. Record the tested image/commit separately. Its restart delta
is a difference of aggregate container restart counts: compare pod identities
and replacements in both snapshots before claiming zero restarts. Confirm memory
samples succeeded; inspect Web logs separately for fatal heap errors. The
collector does not collect those logs or calculate peak memory.

## Card-ready conclusion

> On `[target]`, commit `[sha]` sustained `[duration]` at `[rate]` requests/s
> with `[requests]` requests, `[error rate]` errors, p95 latency of `[p95]`,
> `[restart delta]` Web pod restarts, and peak Web memory of `[peak memory]`.
> Web logs: `[heap-error finding or not collected]`; 5xx responses: `[count/rate]`.
> The result is `[pass/fail/incomplete]`
> against the CC-752 acceptance signals above.
