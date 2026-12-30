/**
 * The feature flag of the PDF extractor, `PDF_EXTRACTOR_SERVICE` in
 * NEXT_PUBLIC_FEATURE_FLAGS. Every entry point checks it first.
 */
import createHttpError from "http-errors";
import { FeatureFlags, hasServerFeatureFlag } from "@/modules/shared";

export function isPdfExtractorEnabled(): boolean {
  return hasServerFeatureFlag(FeatureFlags.PDF_EXTRACTOR_SERVICE);
}

/** With the flag off the extractor answers 404, as if it did not exist. */
export function assertPdfExtractorEnabled(): void {
  if (!isPdfExtractorEnabled()) {
    throw new createHttpError.NotFound("Not found");
  }
}
