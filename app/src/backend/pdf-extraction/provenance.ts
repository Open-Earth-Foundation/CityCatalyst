/**
 * Which text or image each evidence item was read from, and what its check
 * against that artifact says about the document itself. The method lists the
 * artifacts it gave the model; the model never fills provenance. Code matches
 * page numbers and artifact types, and reads no text here.
 */
import type { FieldOutcome, SourceArtifact } from "./contracts";

/**
 * Gives each evidence item the ID of the one artifact of its page. When the
 * page has none or several, code cannot tell which text the model read, so the
 * item gets null. When that page is one of the document's, every claim that
 * cites the item is inconclusive (`source_artifact_unavailable`, see
 * `verifyObservations`). An artifact listed twice counts once.
 */
export function assignSourceArtifacts<E extends { page: number }>(
  evidence: E[],
  artifacts: SourceArtifact[],
): Array<E & { sourceArtifact: string | null }> {
  return evidence.map((item) => {
    const ids = new Set(
      artifacts.filter((a) => a.page === item.page).map((a) => a.id),
    );
    return { ...item, sourceArtifact: ids.size === 1 ? [...ids][0] : null };
  });
}

/**
 * The check of a claim against the original document, from its check against
 * the artifact its evidence was read from (`check`):
 * - the PDF's own text and an image of the page are the document, so it is the
 *   same check (method `same_artifact`);
 * - OCR and corrected OCR may differ from the document, and nothing reads the
 *   page image yet, so it is `not_checked`;
 * - without an artifact nothing was read from the document: `not_checked`.
 * A check that does not apply to the claim does not apply to the document
 * either.
 */
export function originalDocumentOutcome(
  check: FieldOutcome,
  artifact: SourceArtifact | null,
): FieldOutcome {
  if (check.status === "not_applicable") return { status: "not_applicable" };
  if (artifact?.type === "native_text" || artifact?.type === "page_image")
    return { ...check, method: "same_artifact" };
  return { status: "not_checked" };
}
