// Derives on read what a stored result implies, so no two fields can
// contradict each other. Pure functions: no I/O, the input is never changed,
// and nothing here logs PDF content.
import {
  type Issue,
  type ObservationStatus,
  type ObservationView,
  type ResultView,
  type RunRecord,
  type RunStatus,
  type StoredObservation,
  type StoredResult,
  type Summary,
  toSourceRef,
} from "./contracts";
import { extractionState } from "./coverage";

/**
 * The status of an observation, from the check of each claim against the
 * artifact its evidence was read from (`sourceArtifact`):
 * - `failed` when a claim failed;
 * - else `inconclusive` when a claim is inconclusive or not checked, or when an
 *   issue names the observation: a check that names no claim (a broken
 *   `componentOf`, a total its components do not add up to) leaves the claims
 *   as verified on the page, not the observation;
 * - else `verified`.
 * A claim whose check does not apply counts for nothing. With no claim whose
 * check applies nothing was established, so the observation is `inconclusive`;
 * the core always checks the value, so it never stores such an observation.
 *
 * The core also uses this status when it decides an observation's stored
 * `acceptance` (pipeline.ts), so changing it is a change of the verification
 * rules: it needs a `VERIFY_RULE_VERSION` bump, since every stored acceptance
 * was computed with the status as it was.
 */
export function observationStatus(
  observation: Pick<StoredObservation, "observationId" | "verification">,
  issues: readonly Pick<Issue, "observationId">[],
): ObservationStatus {
  const statuses = Object.values(observation.verification.fields).flatMap(
    (outcome) =>
      outcome && outcome.sourceArtifact.status !== "not_applicable"
        ? [outcome.sourceArtifact.status]
        : [],
  );
  if (statuses.includes("failed")) return "failed";
  const open =
    statuses.length === 0 ||
    statuses.some((status) => status !== "verified") ||
    issues.some((issue) => issue.observationId === observation.observationId);
  return open ? "inconclusive" : "verified";
}

function summaryOf(observations: readonly ObservationView[]): Summary {
  const summary: Summary = {
    observations: observations.length,
    verified: 0,
    inconclusive: 0,
    failed: 0,
    accepted: 0,
    rejected: 0,
    undetermined: 0,
  };
  for (const o of observations) {
    summary[o.verification.status] += 1;
    summary[o.acceptance] += 1;
  }
  return summary;
}

/** The distinct pages cited by a value whose check against its artifact verified. */
function pagesWithVerifiedEvidence(stored: StoredResult): number {
  const pageOf = new Map(stored.evidence.map((e) => [e.id, e.page]));
  const pages = new Set<number>();
  for (const o of stored.observations) {
    const evidenceId = o.claimEvidence.value;
    const page = evidenceId ? pageOf.get(evidenceId) : undefined;
    if (
      page !== undefined &&
      o.verification.fields.value?.sourceArtifact.status === "verified"
    )
      pages.add(page);
  }
  return pages.size;
}

/**
 * The result as read: the stored result with its derived fields. Stored
 * objects it does not change are shared with the view, so treat both as
 * read-only.
 */
export function toResultView(stored: StoredResult): ResultView {
  const observations = stored.observations.map((o) => ({
    ...o,
    verification: {
      ...o.verification,
      status: observationStatus(o, stored.issues),
    },
  }));
  const fields = stored.coverage.fields.map((f) => ({
    ...f,
    extraction: extractionState(
      f,
      stored.observations.filter((o) => o.fieldId === f.fieldId).length,
    ),
  }));
  // From the pages each field reports, which leave out a page outside the
  // document. PR 1 counted such a page too, so the two could disagree.
  const reportedPages = new Set(fields.flatMap((f) => f.pagesReported));
  return {
    contractVersion: stored.contractVersion,
    runId: stored.runId,
    source: stored.source,
    adapter: stored.adapter,
    sourceArtifacts: stored.sourceArtifacts,
    observations,
    evidence: stored.evidence,
    coverage: {
      ...stored.coverage,
      modelReportedReviewed: reportedPages.size,
      pagesWithVerifiedEvidence: pagesWithVerifiedEvidence(stored),
      fields,
    },
    issues: stored.issues,
    lineage: stored.lineage,
    summary: summaryOf(observations),
    // A person is asked only for what a person has to judge.
    reviewRequired: stored.issues.some((i) => i.kind === "human_judgment"),
    // More processing (another search, a second reading) is due for a
    // `processing` issue and for a field not searched in full, which raises
    // no issue. An empty result needs none when every field was searched in
    // full: its coverage explains it.
    processingRequired:
      stored.issues.some((i) => i.kind === "processing") ||
      fields.some((f) => f.coverage !== "complete"),
  };
}

/** Milliseconds from one time to a later one; null while either is missing. */
const elapsed = (from: Date | null, to: Date | null) =>
  from && to ? to.getTime() - from.getTime() : null;

/**
 * The status of a run, from what the host stores of it and, once it has one,
 * its stored result. What the result implies comes from its view.
 */
export function runStatusFrom(
  job: RunRecord,
  stored: StoredResult | null,
): RunStatus {
  const view = stored && toResultView(stored);
  return {
    runId: job.runId,
    source: toSourceRef(job.source),
    adapter: { id: job.adapter.id, version: job.adapter.version },
    status: job.status,
    resultRef:
      job.status === "completed" ? `extraction-result:${job.runId}` : null,
    reviewRequired: view?.reviewRequired ?? null,
    processingRequired: view?.processingRequired ?? null,
    summary: view?.summary ?? null,
    coverage: view?.coverage ?? null,
    failure:
      job.status === "failed"
        ? {
            // The host records an error with every failed run; a run without
            // one is reported as an internal error.
            code: job.errorCode ?? "internal_error",
            message:
              job.errorMessage ?? "The run failed without a recorded error",
          }
        : null,
    timings: {
      queuedAt: job.queuedAt.toISOString(),
      startedAt: job.startedAt?.toISOString() ?? null,
      completedAt: job.completedAt?.toISOString() ?? null,
      queueWaitMs: elapsed(job.queuedAt, job.startedAt),
      activeMs: elapsed(job.startedAt, job.completedAt),
    },
    usage: job.usage,
  };
}
