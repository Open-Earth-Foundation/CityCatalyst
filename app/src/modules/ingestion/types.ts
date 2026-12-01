// Types owned by the `ingestion` package, split out of src/util/types.ts (CC-1312).
// Other packages import them from "@/modules/ingestion".

import type { ImportRowIssue, ImportRowOutcome } from "@/modules/ghgi";

export type CityLocationResponse = {
  locode: string;
  name: string;
  country: string;
  latitude: number;
  longitude: number;
};

/** Where a row's scope comes from. */
export type ScopeOrigin =
  "document" | "reference" | "activity-type" | "not-applicable" | "none";

export interface ImportScopeNoteRow {
  rowNumber: number;
  page: number | null;
  /** Row text as in the document: category, else activityType. */
  text: string | null;
  sector: string | null;
  subsector: string | null;
  /** tCO2e; null for a notation-key row. */
  value: number | null;
  gpcRefNo: string;
  scope: string | null;
  scopeOrigin: ScopeOrigin;
  /** Stated scope text when it differs from `scope`. */
  originalScope: string | null;
}

export interface ImportRowPreview {
  totalRows: number;
  importedRows: number;
  skippedRows: number;
  /** Counts of skipped rows by reason, for the review summary line. */
  skippedByIssue: Partial<Record<ImportRowIssue, number>>;
  /** Tonnes CO2e of imported rows left out of BASIC and BASIC+ totals. */
  omittedFromTotalTonnes: number;
  /** Only rows that are skipped, held, or will not count toward completion. */
  rows: ImportRowOutcome[];
  /** Rows with no user decision yet. Approval is rejected while above zero. */
  pendingRows: number;
  /** Every row held for a decision, decided or not. */
  reviewRows: ImportRowReview[];
  /** Rows whose scope cannot be explained: unknown reference, or no matching scope. */
  scopeWarnings?: ImportScopeNoteRow[];
  /**
   * Imported rows whose scope was deduced, not read from the document.
   * Not shown in the UI.
   */
  inferredScopeRows?: ImportScopeNoteRow[];
}

/** A row the import cannot complete without a user decision. */
export interface ImportRowReview {
  /** Key of the row in `mappingConfiguration.overrides`. */
  rowIndex: number;
  issue: ImportRowIssue;
  /** Tonnes CO2e; null on a notation key row. */
  value: number | null;
  notationKey: string | null;
  suggestedRefNo: string;
  chosenRefNo: string;
  sector: string | null;
  subsector: string | null;
  category: string | null;
  activityType: string | null;
  /** Where the row's scope comes from. */
  scopeOrigin: ScopeOrigin;
  /** Scope stated on the row. */
  scope: string | null;
  /** Taxonomy scope of the reference, when the row states another one. */
  expectedScope: number | null;
  quote: string | null;
  /**
   * Found in the extracted text, or null when too short to check. Says nothing
   * about what the quote means.
   */
  quoteFound: boolean | null;
  page: number | null;
  source: string | null;
  decision:
    "keep" | "reclassify" | "correct-scope" | "skip" | "omit" | "unsure" | null;
  /** Row text naming several scopes, for gpc-subsector-scope-combined; null when only pipeline flags raised it. */
  scopeText?: string | null;
  /** External pipeline `total_inclusion` of an asked row, for gpc-subsector-scope-combined. */
  totalInclusion?: string | null;
  finalScope?: string | null;
  decisionToken?: string;
  finalCatalogueScope?: number | null;
  referenceOptions: string[];
}
