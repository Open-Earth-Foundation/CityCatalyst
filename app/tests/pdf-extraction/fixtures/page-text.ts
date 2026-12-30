import {
  ocrArtifacts,
  type PageTextResult,
} from "@/backend/pdf-extraction/page-text";

/**
 * Page text that a test writes by hand, with one OCR artifact per page, as
 * `buildPageText` declares them.
 */
export const withOcrArtifacts = (
  pageText: Omit<PageTextResult, "sourceArtifacts">,
): PageTextResult => ({
  ...pageText,
  sourceArtifacts: ocrArtifacts(pageText.pages.values(), pageText.producer),
});
