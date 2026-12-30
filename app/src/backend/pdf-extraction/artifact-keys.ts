// Where a run's objects live in the artifact store. A key holds IDs only, never
// a document name or any text of the document, and is the same every time for
// the same inputs, so a retry overwrites the object it replaces.
import { STAGES, type Stage } from "./contracts";

const PREFIX = "pdf-extraction/runs";
// Lower case only, so one run never has two prefixes.
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SOURCE_ARTIFACT_ID = /^[a-z0-9-]+$/;

// The errors do not repeat the input: a bad one may be a document name.
function runPrefix(runId: string): string {
  if (!RUN_ID.test(runId)) {
    throw new Error("Invalid run ID for an artifact key");
  }
  return `${PREFIX}/${runId}`;
}

/** A stage artifact of one attempt: `pdf-extraction/runs/<runId>/attempt-<n>/<stage>.json`. */
export function stageKey(runId: string, attempt: number, stage: Stage): string {
  const prefix = runPrefix(runId);
  if (!Number.isSafeInteger(attempt) || attempt < 1) {
    throw new Error("Invalid attempt for an artifact key");
  }
  if (!(STAGES as readonly string[]).includes(stage)) {
    throw new Error("Invalid stage for an artifact key");
  }
  return `${prefix}/attempt-${attempt}/${stage}.json`;
}

/** The stored content of one source artifact, such as a page's text: `pdf-extraction/runs/<runId>/source/<id>.json`. */
export function sourceKey(runId: string, sourceArtifactId: string): string {
  const prefix = runPrefix(runId);
  if (!SOURCE_ARTIFACT_ID.test(sourceArtifactId)) {
    throw new Error("Invalid source artifact ID for an artifact key");
  }
  return `${prefix}/source/${sourceArtifactId}.json`;
}

/** The checked result of a run: `pdf-extraction/runs/<runId>/result.json`. */
export function resultKey(runId: string): string {
  return `${runPrefix(runId)}/result.json`;
}
