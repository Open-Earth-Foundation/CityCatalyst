// Where a run's objects live in the artifact store. A key holds IDs only, never
// a document name or any text of the document, and every key names its
// attempt: two attempts of a run never write one object, so the loser of two
// completions cannot replace the object the winner's row records. Within an
// attempt a key is the same for the same inputs.
import { STAGES, type Stage } from "./contracts";

/** Every key of a run's objects starts with it. */
export const KEY_PREFIX = "pdf-extraction/runs/";
// Lower case only, so one run never has two prefixes.
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SOURCE_ARTIFACT_ID = /^[a-z0-9-]+$/;

// The errors do not repeat the input: a bad one may be a document name.
function attemptPrefix(runId: string, attempt: number): string {
  if (!RUN_ID.test(runId)) {
    throw new Error("Invalid run ID for an artifact key");
  }
  if (!Number.isSafeInteger(attempt) || attempt < 1) {
    throw new Error("Invalid attempt for an artifact key");
  }
  return `${KEY_PREFIX}${runId}/attempt-${attempt}`;
}

/** A stage artifact of one attempt: `pdf-extraction/runs/<runId>/attempt-<n>/<stage>.json`. */
export function stageKey(runId: string, attempt: number, stage: Stage): string {
  const prefix = attemptPrefix(runId, attempt);
  if (!(STAGES as readonly string[]).includes(stage)) {
    throw new Error("Invalid stage for an artifact key");
  }
  return `${prefix}/${stage}.json`;
}

/**
 * The stored content of one source artifact of an attempt, such as a page's
 * text: `pdf-extraction/runs/<runId>/attempt-<n>/source/<id>.json`.
 */
export function sourceKey(
  runId: string,
  attempt: number,
  sourceArtifactId: string,
): string {
  const prefix = attemptPrefix(runId, attempt);
  if (!SOURCE_ARTIFACT_ID.test(sourceArtifactId)) {
    throw new Error("Invalid source artifact ID for an artifact key");
  }
  return `${prefix}/source/${sourceArtifactId}.json`;
}

/** The checked result of an attempt: `pdf-extraction/runs/<runId>/attempt-<n>/result.json`. */
export function resultKey(runId: string, attempt: number): string {
  return `${attemptPrefix(runId, attempt)}/result.json`;
}
