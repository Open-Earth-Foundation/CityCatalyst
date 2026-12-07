# hiap-meed: domain notes

Only what the code and the checks do not say.

## Scoring

- Block scores are absolute weighted sums of 0..1 components, with no run-relative normalization. Two-sided components use 0.5 as neutral, so missing data is not a penalty. One-sided "support" components, such as policy support, use 0.0 when absent.
- Impact uses absolute magnitude for AFOLU V.* removals; other negative values are excluded. Its denominator is a ranking-only magnitude, not net city emissions.
- Weight overrides stay within Impact 0.50-0.60, Alignment 0.20-0.25 and Feasibility 0.20-0.30. Outside that range the methodology is no longer MEED-calibrated.
- A real difference in formulas or step order is a new methodology version, never a region branch inside an existing one. An unsupported (region, methodology, version) combination fails with an explicit error; there is no silent fallback.

## Reports (output plan)

- The service is stateless. The caller sends the stored prioritization snapshot, and CityCatalyst persists snapshots and reports. MLflow and local artifacts are observability, never a read path.
- One report per action, each with its own LLM context. A required upstream failure fails the request; sparse but valid data yields conservative wording.
- Legal authority scope comes only from the release-validated S3 sidecar, never from phrase matching or a per-report LLM call. A missing, stale, low-confidence or conflicting label produces "qualified" or "unspecified" wording. The "ask" line may claim direct municipal leadership only on a validated `full_direct` label.
- Nothing exposed to CityCatalyst carries model reasoning, probabilities, credentials, editor identity or S3 paths.
- A source link is rendered only when the upstream record supplies a public URL; it is never inferred or hard-coded.
- Consumers render chapter title, markdown and limitations only; everything else is provenance.

## Data access

- All Global API access goes through the endpoint clients in `app/services/`, and every consumer reuses the same client method. Internal workflows never call this service's own HTTP routes.
- Reference-data routes are thin adapters: the caller chooses domain scope, and this service owns upstream URLs, limits and selection.
- Routes stay synchronous while the data clients are synchronous; move to async together or not at all.
- Tunable constants live in `scoring_config.py` and `llm_config.yaml`.
- hiap-meed requires locodes like `CL ANT`; CityCatalyst stores `CLANT`.
