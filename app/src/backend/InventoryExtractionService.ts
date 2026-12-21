import { extractVisualPdf } from "@/backend/visual-pdf/extract";
import { ghgiTask } from "@/backend/visual-pdf/ghgi";
import type { ActivityClass } from "@/util/GHGI/activity-class-rules";
import type { ExtractionSummary } from "@/util/GHGI/extraction-summary";
import { isOmittedGPCReference } from "@/util/GHGI/reported-totals";

export type ExtractedRowType = "line_item" | "subtotal" | "total";

export type ExtractedRow = {
  year: number | null;
  sector: string | null;
  subsector: string | null;
  /** GPC scope when present in the document (e.g. "1", "2", "3" for Scope 1/2/3). Fetched from uploaded file when available. */
  scope?: string | null;
  /** Exact scope text emitted by extraction, before normalization. */
  originalScope?: string | null;
  category: string | null;
  totalCO2e: number | null;
  /** Stored but left out of the inventory total (the source marks it excluded). */
  omitFromTotal?: boolean;
  /** External pipeline `scope_basis` (`combined` = several scopes in one value). */
  scopeBasis?: string | null;
  /** External pipeline `total_inclusion` (`included`, `excluded`, `unclear`). */
  totalInclusion?: string | null;
  co2?: number | null;
  ch4?: number | null;
  n2o?: number | null;
  gpcRefNo?: string | null;
  /** Provenance and classification fields on previously stored rows. */
  refSource?: "document" | "inferred" | null;
  activityClass?: ActivityClass | null;
  scopeSource?: "document" | "inferred" | null;
  /** Short verbatim quote the model gives for a III.x.3, in any language. */
  directionEvidence?: string | null;
  /**
   * Whether the quote occurs in the extracted text. This proves the text exists,
   * not what it means: it never decides anything.
   */
  directionEvidenceFound?: boolean | null;
  /** Evidence from the source PDF. The numeric total is already in tonnes. */
  printedValue?: string | null;
  uncertainty?: string | null;
  page?: number | null;
  /** User decision on a row held for review (`mappingConfiguration.overrides`). */
  reviewDecision?: "keep" | "reclassify" | "skip" | null;
  /** Reference the model suggested, kept when the user chose another one. */
  suggestedRefNo?: string | null;
  source?: string | null;
  /** Methodology name when present (e.g. Fuel Sales, Direct Measure, Geographic). Used to create ActivityValue. */
  methodology?: string | null;
  /** Activity amount when present (e.g. fuel consumed, distance). */
  activityAmount?: number | null;
  /** Unit for activity amount (e.g. tonnes, litres, km, GJ). */
  activityUnit?: string | null;
  /** Activity/fuel/vehicle type when present (e.g. Diesel, Natural gas). */
  activityType?: string | null;
  /** Data source description when present. */
  activityDataSource?: string | null;
  /** Data quality when present (e.g. high, medium, low). */
  activityDataQuality?: string | null;
  /** Notation key when the row has no measured emissions (NE, NO, IE, C). */
  notationKey?: string | null;
  /**
   * What the row is in the source table. Only `line_item` rows are imported.
   * Subtotals and totals are kept apart to reconcile the imported sum.
   * Missing on rows stored before this field existed (treated as `line_item`).
   */
  rowType?: ExtractedRowType | null;
  /** Unit as printed in the source. */
  unit?: string | null;
  emissionFactorUnit?: string | null;
  emissionFactorSource?: string | null;
  emissionFactorDescription?: string | null;
  emissionFactorYear?: number | null;
  emissionFactorCO2?: number | null;
  emissionFactorCH4?: number | null;
  emissionFactorN2O?: number | null;
  emissionFactorTotalCO2e?: number | null;
  emissionFactorQuality?: string | null;
  /** 1-based Excel row in the source sheet, when the file was parsed from xlsx. */
  sourceRowNumber?: number | null;
};

/** Display only. The sum never selects pages or changes the model's rows. */
export function sumImported(rows: ExtractedRow[]): number {
  return rows.reduce(
    (sum, row) =>
      row.omitFromTotal || isOmittedGPCReference(row.gpcRefNo?.trim())
        ? sum
        : sum + (row.totalCO2e ?? 0),
    0,
  );
}

/** Adapt one full-report answer to the same stored rows used by preview and approval. */
export async function extractInventoryFromPdf(
  bytes: Buffer,
  pageMarkdown: readonly string[],
  target: { city: string; year: number },
  onProgress: (current: number, total: number) => Promise<void>,
): Promise<{ rows: ExtractedRow[]; summary: ExtractionSummary }> {
  const { data, pages, selectedPages } = await extractVisualPdf(
    bytes,
    ghgiTask(target),
    undefined,
    { pageMarkdown, onProgress },
  );
  const rows = data.rows.map((row): ExtractedRow => ({
    year: target.year,
    sector: null,
    subsector: null,
    category: row.label,
    gpcRefNo: row.gpc,
    scope: row.scope,
    totalCO2e: row.valueT,
    notationKey: row.notation,
    omitFromTotal: row.omit === true,
    totalInclusion:
      row.omit == null ? null : row.omit ? "excluded" : "included",
    page: row.page,
    source: row.label,
    printedValue: row.printedValue,
    unit: row.unit,
    uncertainty: row.uncertainty,
  }));
  const total = data.reportedTotal;
  return {
    rows,
    summary: {
      selectedPages,
      targetYear: target.year,
      yearAssumed: false,
      importedSum: sumImported(rows),
      reportedTotals:
        total?.valueT == null
          ? []
          : [
              {
                label: total.label,
                value: total.valueT,
                year: target.year,
                sector: null,
                subsector: null,
                scope: null,
                level: "total",
              },
            ],
      droppedRows: {},
      visual: {
        reportedTotal: total,
        uncertainties: data.uncertainties,
        pageUncertainties: pages.flatMap(({ page, uncertainties }) =>
          uncertainties.map((reason) => ({ page, reason })),
        ),
      },
    },
  };
}
