/**
 * Path C: Extract GHG inventory line items from document text using the LLM wrapper.
 * Output shape matches pdf-emissions-reports-analysis schema (year, sector, subsector, category, totalCO2e, etc.).
 * Prompts ask for canonical sector/subsector names and GPC reference numbers when present in the document.
 */

import {
  createLLMClient,
  LLMError,
  LLMErrorCode,
} from "@/modules/shared/server";
import { logger } from "@/modules/shared";
import {
  EXTRACTION_RESPONSE_SCHEMA,
  STRUCTURED_EXTRACTION_RESPONSE_SCHEMA,
} from "@/backend/extraction-response-schema";
import type { StructuredDocument } from "@/backend/StructuredDocumentArtifact";
import {
  buildTableBundles,
  bundleText,
  continuationChain,
  type TableBundle,
} from "@/util/GHGI/table-bundles";
import {
  findCell,
  readCell,
  type CellRead,
  type SourceCell,
} from "@/util/GHGI/cell-values";
import { getLlmChunkConcurrency, mapPool } from "@/backend/asyncPool";
import { resolveGpcRefNo } from "@/util/GHGI/gpc-ref-resolver";
import { applyActivityClassRules } from "@/util/GHGI/activity-class-rules";
import {
  isQuoteInText,
  normalizeForQuoteMatch,
} from "@/backend/ingest/plugins/ccra/verify-quotes";
import {
  GRID_GENERATION_GPC_REF,
  isImportedWasteRef,
  isOmittedGPCReference,
} from "@/util/GHGI/reported-totals";
import { toCanonical } from "@/util/notation-keys";
import {
  detectNumberStyle,
  inheritedPageScales,
  isLineItemValueInNumbers,
  isValueInNumbers,
  numbersInText,
  numbersInTableCells,
  numbersOnTableLines,
  parseNumberString,
  yearEvidence,
  namesLargeUnit,
  namesSmallUnit,
  namesKilogram,
  namesMegatonne,
  namesUnit,
  KILOTONNE_PATTERNS,
  pageScaleEvidence,
  type NumberStyle,
  type Scale,
} from "@/util/GHGI/source-text";
import {
  RECONCILIATION_TOLERANCE,
  isGrandTotal,
  namesRemovals,
  reconciliationTargets,
  removalsTotals,
  targetDeviation,
  type DroppedRowReason,
  type ExtractionSummary,
  type ReportedTotal,
} from "@/util/GHGI/extraction-summary";
import gpcReferenceTable from "@/util/GHGI/data/gpc-reference-table.json";
import {
  STRUCTURED_SYSTEM_PROMPT,
  SYSTEM_PROMPT,
} from "@/backend/extraction-system-prompt";
import {
  isActivityClass,
  type ActivityClass,
} from "@/util/GHGI/activity-class-rules";

/** GPC reference → scope in the taxonomy (null for I.4.4, which has no scope). */
const gpcRefScopes = new Map(
  (gpcReferenceTable as { gpcRefNo: string; scope?: number | null }[]).map(
    (row) => [row.gpcRefNo, row.scope ?? null],
  ),
);

/**
 * A reference copied from the document is kept only when the GPC taxonomy has it.
 * "I.1" with scope 2 becomes I.1.2. Combined or placeholder references
 * ("III.1.1/2", "III.X.1") are dropped; the sector, sub-sector and scope resolve them.
 * A reference whose taxonomy scope differs from the row's scope column is dropped
 * too: the column is the more reliable of the two (a copied reference from the
 * row above is a common model slip). The taxonomy scope is used, not the last
 * digit, because waste references (III.1.2 is scope 3) do not follow it.
 */
export function canonicalGpcRefNo(
  ref: string | null | undefined,
  scope?: string | null,
): string | null {
  const trimmed = ref?.trim();
  if (!trimmed) return null;
  if (gpcRefScopes.has(trimmed)) {
    const refScope = gpcRefScopes.get(trimmed);
    // A III.x.3 is never dropped or replaced here: the review shows the conflict.
    if (
      scope &&
      refScope != null &&
      String(refScope) !== scope &&
      !isImportedWasteRef(trimmed)
    ) {
      return null;
    }
    return trimmed;
  }
  if (scope && gpcRefScopes.has(`${trimmed}.${scope}`)) {
    return `${trimmed}.${scope}`;
  }
  return null;
}

/**
 * Labels that mean a sum, whatever rowType the model gave. "Subsector total" is not
 * here: the prompt uses it for a sub-sector that has no activity breakdown.
 * An unqualified "Total" or "Grand total" without a scope is a grand total; a scoped
 * "Total" is the total of one scope column, so a subtotal. A sector's "Total" is
 * demoted later, when it equals that sector's line items (finalizeExtractedRows).
 * The others are subtotals.
 */
const GRAND_TOTAL_LABEL = /^\(?\s*(grand\s+)?total\s*\)?$/i;
const SUBTOTAL_LABEL =
  /^\(?\s*(all\s+[ivx]+\s+emissions|sub-?\s?total)\s*\)?$/i;

function sumLabelLevel(row: ExtractedRow): "subtotal" | "total" | null {
  const labels = [row.category, row.activityType]
    .map((label) => label?.trim())
    .filter((label): label is string => !!label);
  if (labels.some((label) => GRAND_TOTAL_LABEL.test(label))) {
    return row.scope ? "subtotal" : "total";
  }
  if (labels.some((label) => SUBTOTAL_LABEL.test(label))) return "subtotal";
  return null;
}

/** Max chars of extraction LLM response to include in logs (avoids huge payloads). */
const EXTRACTION_LOG_LIMIT = 4000;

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
  /**
   * Where the reference came from. `document` is the model's claim, kept only
   * when the reference text is found in the extracted text.
   */
  refSource?: "document" | "inferred" | null;
  /**
   * What the row measures. New extractions always write this key (a class or
   * `null`); a stored row without the key predates this field.
   */
  activityClass?: ActivityClass | null;
  /**
   * Where the scope came from. `inferred` when an activity-class rule set or
   * changed the scope; `document` when the row's reference is printed in the
   * document. Unset when the scope is the model's own and no rule changed it.
   */
  scopeSource?: "document" | "inferred" | null;
  /** Short verbatim quote the model gives for a III.x.3, in any language. */
  directionEvidence?: string | null;
  /**
   * Whether the quote occurs in the extracted text. This proves the text exists,
   * not what it means: it never decides anything.
   */
  directionEvidenceFound?: boolean | null;
  /** Page of the extracted text, when extraction ran page by page. */
  page?: number | null;
  /**
   * `not_found`: the model's raw totalCO2e (before the unit multiplier) is not
   * printed in the row's source text, exactly or with a scale the page's unit
   * captions allow. The row is kept and goes to review.
   */
  valueCheck?: "not_found" | null;
  /**
   * `missing`: the row has no unit on a page whose captions name kt, Mt, Gg or
   * kg. It is kept as tonnes, not rescaled, and goes to review.
   */
  unitCheck?: "missing" | null;
  /**
   * `caption_other`: the model labeled the row with the target year, but the
   * page's table captions name only other years. The row keeps its year and
   * goes to review.
   */
  yearCheck?: "caption_other" | null;
  /**
   * Structured path: the value as printed in its cell, as the model copied it
   * (normalized by `readCell` when the read succeeded).
   */
  totalCO2eText?: string | null;
  /** Structured path: the model's reference of the value cell (`t3:r5:c2`). */
  valueCell?: string | null;
  /** Structured path: the model's references of the gas cells. */
  co2Cell?: string | null;
  ch4Cell?: string | null;
  n2oCell?: string | null;
  /** Structured path: the cell the value was read from, when the read succeeded. */
  sourceCell?: SourceCell | null;
  /** Structured path: where the value's unit was found (`readCell`). */
  unitSource?: "column" | "row" | "table" | "caption" | null;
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
  /** Unit of totalCO2e as written in the source (t, kt, Mt, tCO2e). Converted to tonnes after extraction. */
  unit?: string | null;
  emissionFactorUnit?: string | null;
  emissionFactorSource?: string | null;
  emissionFactorDescription?: string | null;
  emissionFactorYear?: number | null;
  emissionFactorCO2?: number | null;
  emissionFactorCH4?: number | null;
  emissionFactorN2O?: number | null;
  emissionFactorTotalCO2e?: number | null;
  /** 1-based Excel row in the source sheet, when the file was parsed from xlsx. */
  sourceRowNumber?: number | null;
};

/** User message prefix when no target year. When target year is set, year instruction is injected before document. */
const USER_PROMPT_PREFIX = `Document text:\n\n`;

/** Prefix when sending a segment of a longer document (chunked extraction). Reinforces same granularity as full-document. */
const SEGMENT_PROMPT_PREFIX = `The following text is one segment of a longer emissions report. Prefer tables that present a full-coverage emissions summary (comprehensive inventory with multiple sectors/subsectors/activities)—e.g. "Citywide GHG Emissions Summary", "Emissions by sector", "Inventory summary". When the report has no such table and gives each sector in its own table, use those per-sector tables once each. Ignore executive summary totals, methodology-only text, and per-capita tables. Apply the same granularity rules as for a full document:
- If this segment contains activity-level data (e.g. breakdown by fuel type, building type, category): extract one row per activity with totalCO2e for that activity; do not collapse to a single subsector or sector total.
- If this segment contains only subsector-level data: extract one row per subsector with totalCO2e for that subsector; set category to "Subsector total" or the subsector name.
- If this segment contains only sector-level totals: output one row per sector.
- Never output a single aggregated row when the segment shows multiple line items (multiple activities, subsectors, or sectors). Extract every row you see in the inventory tables.
- If the table has columns by year (e.g. CY 2015): year = the column header (2015); totalCO2e = tCO₂e from that column for that row; activityAmount = Consumed from that column; one output row per table row, do not collapse the year column into one total.
- Set rowType on every row ("line_item", "subtotal" or "total"). Scope 1/2/3 columns give one line_item row each; BASIC, BASIC+, Total and sub-total columns or rows are never line_item. Convert to tonnes when the unit is stated and set "unit" to "t".
- Numbers: output numeric fields as JSON numbers; strip thousand separators (e.g. 48,000 → 48000); use decimal point for decimals (1,5 → 1.5).\n\nSegment text:\n\n`;

/** Max document length in a single LLM request; above CHUNK_THRESHOLD we split into chunks. */
const MAX_DOCUMENT_CHARS = 80_000;

/** When content exceeds this length, we extract in chunks to avoid timeouts and token limits. */
const CHUNK_THRESHOLD = 50_000;
const CHUNK_SIZE = 40_000;
const CHUNK_OVERLAP = 4_000;

/**
 * Document content is user-controlled; callers should enforce rate limiting and monitor
 * for suspicious extraction patterns. We reject content that clearly looks like
 * prompt-injection (instruction-like text at the start of the document).
 */
const PROMPT_INJECTION_LOOKUP_LENGTH = 400;
const PROMPT_INJECTION_PREFIXES = [
  "ignore previous instructions",
  "ignore all previous",
  "disregard all previous",
  "you are now",
  "new instructions:",
  "system:",
  "assistant:",
  "### instruction",
  "### system",
];

/**
 * Message of the LLMError thrown when the year filter drops every row of an
 * extraction (both paths). Callers match it to fall back or to translate it.
 */
export const TARGET_YEAR_NOT_FOUND = "Inventory not found for the target year";

export type ExtractOptions = {
  /** When set, prompt and filter so only rows for this year are returned (inventory year). */
  targetYear?: number;
  /** Called after each chunk when extraction runs in chunks (current 1-based, total). Used for progress polling. */
  onChunkProgress?: (current: number, total: number) => void | Promise<void>;
};

export type ExtractionResult = {
  rows: ExtractedRow[];
  summary: ExtractionSummary;
};

const MAX_REPORTED_TOTALS = 200;

/** A page needs at least this many numbers of 3+ digits to be sent to the model. */
const MIN_NUMBERS_PER_PAGE = 8;
/** Above this many candidate pages, per-page extraction costs too much; use chunks. */
const MAX_CANDIDATE_PAGES = 150;
/**
 * A page run may be this far from a grand total and still be chosen. Wider than
 * the review warning (1%): the model can miss a few rows of a dense table, and the
 * warning still tells the user.
 */
const PAGE_SELECTION_TOLERANCE = 0.1;
/**
 * Longest run of consecutive pages a single inventory table may span. A report that
 * gives one table per sector (agriculture, transport, stationary energy, waste, IPPU,
 * forestry) spreads one inventory over five or six pages.
 */
const MAX_PAGES_PER_TABLE = 6;
/** A run must span this many sectors to be matched against a total below the share. */
const MIN_SECTORS_FOR_MINOR_TOTAL = 3;

export type DocumentPage = { page: number; text: string };

/**
 * Split OCR output into pages: Mistral writes `<!-- page: N -->` before each page;
 * pdftotext separates pages with form feeds. Returns [] when there are no page breaks.
 */
export function splitDocumentPages(content: string): DocumentPage[] {
  const marker = /<!--\s*page:\s*(\d+)\s*-->/g;
  const matches = [...content.matchAll(marker)];
  if (matches.length >= 2) {
    return matches.map((match, i) => {
      const start = (match.index ?? 0) + match[0].length;
      const end =
        i + 1 < matches.length
          ? (matches[i + 1].index ?? content.length)
          : content.length;
      return { page: Number(match[1]), text: content.slice(start, end) };
    });
  }
  const formFeedPages = content.split("\f");
  if (formFeedPages.length >= 2) {
    return formFeedPages.map((text, i) => ({ page: i + 1, text }));
  }
  return [];
}

/** Pages with enough numbers to hold an emissions table. */
export function isCandidatePage(text: string): boolean {
  return (text.match(/\d[\d,]{2,}/g) ?? []).length >= MIN_NUMBERS_PER_PAGE;
}

type PageResult = { page: number; result: ExtractionResult };

const EMPTY_RESULT: ExtractionResult = {
  rows: [],
  summary: {
    reportedTotals: [],
    droppedRows: {},
    importedSum: 0,
    yearAssumed: false,
  },
};

/**
 * Distance of a page's line items from a grand total on the same page, for pages
 * holding GPC rows (scope and reference). Null when there is nothing to compare.
 */
function ownTotalDeviation({ rows, summary }: ExtractionResult): number | null {
  if (!rows.some((row) => row.scope && row.gpcRefNo)) return null;
  // A total not printed on the page is no reason to ask again (CC-1163).
  const totals = summary.reportedTotals.filter(
    (t) => isGrandTotal(t) && t.value !== 0 && t.inText !== false,
  );
  if (totals.length === 0) return null;
  return Math.min(
    ...totals.map(
      (t) => Math.abs(summary.importedSum - t.value) / Math.abs(t.value),
    ),
  );
}

function mergeDropped(
  target: ExtractionSummary["droppedRows"],
  source: ExtractionSummary["droppedRows"],
): void {
  for (const [reason, count] of Object.entries(source) as [
    DroppedRowReason,
    number,
  ][]) {
    target[reason] = (target[reason] ?? 0) + count;
  }
}

/**
 * Choose the rows of one inventory table out of per-page extractions.
 * Candidates are runs of 1 to MAX_PAGES_PER_TABLE consecutive pages whose line items
 * add up to a grand total of the document within PAGE_SELECTION_TOLERANCE; a page
 * joins a run only when it brings the sum closer to that total.
 * Ranking: runs with GPC rows (scope and reference) that reconcile within 1% first,
 * then other runs with GPC rows, then runs without them. Inside the 1% band the run
 * with more GPC rows wins, then the closer sum; outside it, the closer sum wins.
 * Year: pages are finalized with the year assumption deferred. When any line item
 * names a year, year-less rows are dropped here; when none does, the target year is
 * assumed and a run must reconcile within 1%. Without a target year no year logic runs.
 * Totals with a scope are never grand totals; sector totals were demoted per page.
 * A page that adds only notation-key rows with scope and reference (NO, IE, NE, C)
 * leaves the sum unchanged; it still joins the run as a continuation of the table.
 * Inside one tier, a run that reaches a net total beats one that reaches only a gross
 * total: the gross sum leaves out the forestry removals. GPC rows still rank first.
 * Without a candidate every page's rows are kept (fallback).
 */
function selectPages(
  input: PageResult[],
  targetYear?: number,
): ExtractionResult {
  const droppedRows: ExtractionSummary["droppedRows"] = {};
  for (const p of input)
    mergeDropped(droppedRows, p.result.summary.droppedRows);

  // Line items only, as in the chunk path: a year on a total alone says nothing
  // about the year of year-less line items.
  const documentNamesYear =
    targetYear != null &&
    input.some(
      (p) =>
        p.result.rows.some((row) => row.year != null) ||
        (p.result.summary.droppedRows.other_year ?? 0) > 0 ||
        (p.result.summary.droppedRows.caption_year ?? 0) > 0 ||
        (p.result.summary.droppedRows.missing_year ?? 0) > 0,
    );
  const yearAssumed =
    targetYear != null &&
    !documentNamesYear &&
    input.some((p) => p.result.rows.length > 0);
  const sorted = [...input]
    .sort((a, b) => a.page - b.page)
    .map((p): PageResult => {
      const yearless = p.result.rows.filter((row) => row.year == null);
      if (yearless.length === 0 || targetYear == null) return p;
      const rows = documentNamesYear
        ? p.result.rows.filter((row) => row.year != null)
        : p.result.rows.map((row) =>
            row.year == null ? { ...row, year: targetYear ?? null } : row,
          );
      if (documentNamesYear) {
        droppedRows.missing_year =
          (droppedRows.missing_year ?? 0) + yearless.length;
      }
      return {
        page: p.page,
        result: {
          rows,
          summary: { ...p.result.summary, importedSum: sumImported(rows) },
        },
      };
    });
  // A total is tied to its rows when a kept line item of the target year sits on
  // its page or the page before, or, for a total on a table line (a summary table
  // far from the detail), on any page. Otherwise it is no target. A total without
  // page-path information (no page, or no page source) stays unknown.
  const rowPages = new Set(
    sorted
      .filter((p) =>
        p.result.rows.some(
          (row) =>
            (targetYear == null || row.year === targetYear) &&
            row.yearCheck !== "caption_other",
        ),
      )
      .map((p) => p.page),
  );
  const reportedTotals = sorted.flatMap((p) =>
    p.result.summary.reportedTotals.map((total): ReportedTotal => {
      if (total.page == null || total.onTableLine === undefined) return total;
      return {
        ...total,
        rowsNearby:
          rowPages.has(total.page) ||
          rowPages.has(total.page - 1) ||
          (total.onTableLine && rowPages.size > 0),
      };
    }),
  );
  // Without any year in the document a wrong table cannot be told apart by year:
  // accept only a run that reconciles within the review tolerance.
  const selectionTolerance = yearAssumed
    ? RECONCILIATION_TOLERANCE
    : PAGE_SELECTION_TOLERANCE;

  // Same targets as the review screen. A sector total the model marked "total" must
  // not select a single sector, and a small table with a total of its own is no
  // target. A net total (gross minus forestry removals) is: a run that spans several
  // sectors may match it, a single sector may not.
  const targets = reconciliationTargets(reportedTotals, targetYear);
  const grandTotals = targets.grand;
  const allTotals = [...targets.grand, ...targets.net];

  type Run = {
    start: number;
    end: number;
    rows: number;
    structured: number;
    deviation: number;
    /** Within the review tolerance of a net total (forestry removals included). */
    viaNet: boolean;
  };
  const tier = (run: Run): number =>
    (run.structured > 0 ? 0 : 2) +
    (run.deviation <= RECONCILIATION_TOLERANCE ? 0 : 1);
  const better = (a: Run, b: Run): boolean => {
    if (tier(a) !== tier(b)) return tier(a) < tier(b);
    const inBand = tier(a) % 2 === 0;
    // Same tier: the run that reaches a net total keeps the removals the other leaves out.
    if (inBand && a.viaNet !== b.viaNet) return a.viaNet;
    if (inBand && a.structured !== b.structured) {
      return a.structured > b.structured;
    }
    // Two tables of one report that both reach a total: take the more detailed one
    // (sector tables over the same total split by greenhouse gas).
    if (
      inBand &&
      a.structured === 0 &&
      b.structured === 0 &&
      a.rows !== b.rows
    ) {
      return a.rows > b.rows;
    }
    if (a.deviation !== b.deviation) return a.deviation < b.deviation;
    return a.rows > b.rows;
  };

  let best: Run | null = null;
  for (let start = 0; start < sorted.length; start++) {
    let sum = 0;
    let rowCount = 0;
    let structured = 0;
    // Deviation from each reported total at the previous page of the run.
    const previous = allTotals.map(() => Infinity);
    const runSectors = new Set<string>();
    // A row repeated on the next page (a table row carried over) counts once.
    const runKeys = new Set<string>();
    for (
      let end = start;
      end < sorted.length && end - start < MAX_PAGES_PER_TABLE;
      end++
    ) {
      // A run must be consecutive pages of the document.
      if (end > start && sorted[end].page !== sorted[end - 1].page + 1) break;
      // A row held because its table's caption names another year
      // (`yearCheck`) does not help a run reach a total of the target year.
      const rows = sorted[end].result.rows.filter(
        (r) => r.yearCheck !== "caption_other",
      );
      // Notation keys of the same GPC table carry no value but belong to the run.
      const notationOnly =
        rows.length > 0 &&
        rows.every(
          (r) => r.totalCO2e == null && r.notationKey && r.scope && r.gpcRefNo,
        );
      const fresh = rows.filter((r) => !runKeys.has(repeatKey(r)));
      for (const r of fresh) {
        runKeys.add(repeatKey(r));
        const sector = r.sector?.trim().toLowerCase();
        if (sector) runSectors.add(sector);
      }
      sum += sumImported(fresh);
      rowCount += fresh.length;
      structured += fresh.filter((r) => r.scope && r.gpcRefNo).length;
      if (rowCount === 0) continue;
      const deviations = allTotals.map((total) =>
        targetDeviation(sum, total, targets.scale),
      );
      const eligible = allTotals.map(
        (total) =>
          grandTotals.includes(total) ||
          runSectors.size >= MIN_SECTORS_FOR_MINOR_TOTAL,
      );
      const deviation = Math.min(
        ...deviations.filter((_, index) => eligible[index]),
      );
      // A page that moves the sum away from every total is not part of the table.
      // A page of notation keys leaves the sum where it is and stays.
      const improved = deviations.some(
        (d, index) => eligible[index] && d < previous[index],
      );
      const unchanged = deviations.every(
        (d, index) => !eligible[index] || d <= previous[index],
      );
      if (!improved && !(notationOnly && unchanged)) break;
      deviations.forEach((d, index) => {
        previous[index] = d;
      });
      if (deviation > selectionTolerance) continue;
      // allTotals lists the grand totals first, then the net ones.
      const viaNet = deviations.some(
        (d, index) =>
          index >= grandTotals.length &&
          eligible[index] &&
          d <= RECONCILIATION_TOLERANCE,
      );
      const run = {
        start,
        end,
        rows: rowCount,
        structured,
        deviation,
        viaNet,
      };
      if (!best || better(run, best)) best = run;
    }
  }

  const base = { reportedTotals, targetYear: targetYear ?? null };

  // All pages, deduped across pages. Rows are already in tonnes and already
  // filtered by year, so a second pass only removes repeats.
  const buildFallback = (): ExtractionResult => {
    const dropped = { ...droppedRows };
    const merged = finalizeExtractedRows(
      sorted.flatMap((p) => p.result.rows),
      targetYear,
    );
    mergeDropped(dropped, merged.summary.droppedRows);
    return {
      rows: merged.rows,
      summary: {
        ...base,
        droppedRows: dropped,
        importedSum: merged.summary.importedSum,
        yearAssumed,
        pageSelection: "fallback",
        selectedPages: sorted
          .filter((p) => p.result.rows.length > 0)
          .map((p) => p.page),
      },
    };
  };

  if (best && best.deviation > RECONCILIATION_TOLERANCE) {
    // A run that only roughly reaches a total can be a part of the inventory (the
    // per-sector tables of one report cover 99% of the gross total and leave out a
    // small sector and the forestry removals). Take every page instead when the
    // whole document reconciles with a reported total.
    const fallback = buildFallback();
    const wholeDeviation = Math.min(
      ...allTotals.map((total) =>
        targetDeviation(fallback.summary.importedSum, total, targets.scale),
      ),
    );
    logger.info(
      {
        runDeviation: best.deviation,
        runSum: sumImported(
          sorted.slice(best.start, best.end + 1).flatMap((p) => p.result.rows),
        ),
        wholeSum: fallback.summary.importedSum,
        wholeDeviation,
        totals: allTotals,
      },
      "Rough page run compared with the whole document",
    );
    if (wholeDeviation <= RECONCILIATION_TOLERANCE) return fallback;
  }

  if (best) {
    // A run reached a total without the rows held for another caption year
    // (`yearCheck`): they are another year's table, so they are dropped.
    const heldYear = (row: ExtractedRow) => row.yearCheck === "caption_other";
    const countable = (p: PageResult) =>
      p.result.rows.filter((row) => !heldYear(row)).length;
    // Pages without such rows (another year's table) lead no run.
    let first = best.start;
    while (first < best.end && countable(sorted[first]) === 0) first++;
    const chosen = sorted.slice(first, best.end + 1);
    const otherRows = sorted
      .filter((p) => !chosen.includes(p))
      .reduce((n, p) => n + p.result.rows.length, 0);
    if (otherRows > 0) droppedRows.other_page = otherRows;
    const keys = new Set<string>();
    const rows: ExtractedRow[] = [];
    for (const row of chosen.flatMap((p) => p.result.rows)) {
      if (heldYear(row)) {
        droppedRows.caption_year = (droppedRows.caption_year ?? 0) + 1;
        continue;
      }
      const key = repeatKey(row);
      if (keys.has(key)) {
        droppedRows.duplicate = (droppedRows.duplicate ?? 0) + 1;
        continue;
      }
      keys.add(key);
      rows.push(row);
    }
    return {
      rows,
      summary: {
        ...base,
        droppedRows,
        importedSum: sumImported(rows),
        yearAssumed: yearAssumed && rows.length > 0,
        pageSelection: "reconciled",
        selectedPages: chosen.map((p) => p.page),
      },
    };
  }

  return buildFallback();
}

/** GPC reference of the AFOLU land-use rows, where the forestry removals live. */
const REMOVALS_GPC_REF = /^V\.2(\.|$)/i;

/**
 * True when the rows hold a removals line item with a value: a V.2 reference, or a
 * sub-sector or category that names forestry or removals. The sector alone does not
 * count: the livestock rows sit under "Agriculture, Forestry And Other Land Use" too.
 * A notation key (NE, NO) imports no amount, so it does not cover the removals.
 */
function hasRemovalsLineItem(rows: ExtractedRow[]): boolean {
  return rows.some(
    (row) =>
      row.totalCO2e != null &&
      row.totalCO2e !== 0 &&
      ((row.gpcRefNo != null && REMOVALS_GPC_REF.test(row.gpcRefNo)) ||
        [row.subsector, row.category].some(
          (text) => text != null && namesRemovals(text),
        )),
  );
}

/**
 * Record the removals totals and subtotals the document reports while the rows hold
 * no removals line item, so the review screen can warn that the imported sum leaves
 * them out.
 */
function withOrphanRemovals(result: ExtractionResult): ExtractionResult {
  const removals = removalsTotals(
    result.summary.reportedTotals,
    result.summary.targetYear,
  );
  if (removals.length === 0 || hasRemovalsLineItem(result.rows)) return result;
  return {
    rows: result.rows,
    summary: { ...result.summary, orphanRemovals: removals },
  };
}

/**
 * Choose the rows of one inventory table out of per-page extractions (see
 * selectPages) and flag removals totals that have no line item.
 * Exported for unit tests.
 */
export function selectReconciledPages(
  input: PageResult[],
  targetYear?: number,
): ExtractionResult {
  return withOrphanRemovals(selectPages(input, targetYear));
}

/**
 * Extract inventory rows from document text using the configured LLM.
 * Returns the rows only; use extractInventoryFromDocument for the reconciliation summary.
 */
export async function extractInventoryRowsFromDocument(
  documentContent: string,
  options?: ExtractOptions,
): Promise<ExtractedRow[]> {
  return (await extractInventoryFromDocument(documentContent, options)).rows;
}

/**
 * Extract inventory rows from document text using the configured LLM.
 * Document content is user-controlled; prompt-injection risk is mitigated by rejecting
 * content that starts with instruction-like text. API layer should use rate limiting
 * and monitor for suspicious extraction patterns.
 *
 * @param documentContent - Raw text from PDF (or other source); must be end-user content
 * @param options - Optional targetYear to extract only that year (e.g. inventory year)
 * @returns Array of normalized row objects; throws on parse or LLM failure
 * @throws LLMError with BAD_REQUEST if content appears to be prompt-injection
 */
export async function extractInventoryFromDocument(
  documentContent: string,
  options?: ExtractOptions,
): Promise<ExtractionResult> {
  return withProvenance(
    await extractRowsFromDocument(documentContent, options),
    documentContent,
  );
}

/**
 * verifyRowProvenance (references, direction quotes, activity-class rules)
 * on extracted rows, and the reconciliation sum after it.
 */
function withProvenance(
  result: ExtractionResult,
  documentContent: string,
): ExtractionResult {
  const rows = verifyRowProvenance(result.rows, documentContent);
  // The activity-class rules can move a row onto or off a reference left out
  // of the total (I.4.4), so the reconciliation sum is taken after them.
  // Mismatch and deviation are derived from it on read (reconcileExtraction).
  return {
    ...result,
    rows,
    summary: { ...result.summary, importedSum: sumImported(rows) },
  };
}

/** Numbers on a line without separators, so "1,188,394" reads as 1188394. */
function lineNumbers(line: string): string[] {
  return (line.match(/\d[\d.,\s]*\d|\d/g) ?? []).map((number) =>
    number.replace(/[.,\s]/g, ""),
  );
}

/** Escapes every regular expression metacharacter so text matches literally. */
function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * True when the document prints the reference on the row's own line: the same
 * line as its value or notation key, on its page when that is known. A legend or
 * a table of contents elsewhere is not the document stating it for this row.
 */
function isReferenceOnRowLine(
  row: ExtractedRow,
  ref: string,
  documentContent: string,
): boolean {
  const pageText = splitDocumentPages(documentContent).find(
    (page) => page.page === row.page,
  )?.text;
  const pattern = new RegExp(`(?<![\\w.])${escapeRegExp(ref)}(?![\\w]|\\.\\d)`);
  const value =
    row.totalCO2e == null
      ? null
      : String(Math.abs(row.totalCO2e)).replace(/\./g, "");
  return (pageText ?? documentContent).split("\n").some((rawLine) => {
    const line = normalizeForQuoteMatch(rawLine);
    if (!pattern.test(line)) return false;
    const rest = line.replace(pattern, " ");
    return value != null
      ? lineNumbers(rest).includes(value)
      : !!row.notationKey &&
          new RegExp(`\\b${escapeRegExp(row.notationKey)}\\b`).test(rest);
  });
}

/**
 * Checks what the model said about each row against the extracted text. A claim
 * of `document` stands only when the reference is on the row's own line. A quote
 * is marked found or not found, or left unmarked when too short to tell; no
 * result confirms a row. Exported for unit tests.
 */
export function verifyRowProvenance(
  rows: ExtractedRow[],
  documentContent: string,
): ExtractedRow[] {
  const text = normalizeForQuoteMatch(documentContent);
  const checked = rows.map((row): ExtractedRow => {
    const ref = row.gpcRefNo?.trim();
    const stated =
      !!ref &&
      row.refSource === "document" &&
      isReferenceOnRowLine(row, ref, documentContent);
    const out: ExtractedRow = {
      ...row,
      refSource: ref ? (stated ? "document" : "inferred") : null,
      directionEvidenceFound: row.directionEvidence
        ? isQuoteInText(row.directionEvidence, text)
        : null,
    };
    // Keep the original reference even if its scope conflicts. The review
    // resolves the conflict instead of silently deriving a different one.
    return out;
  });
  return fillMissingGpcRefNo(applyActivityClassRules(checked)).map((row) =>
    row.gpcRefNo && !row.refSource ? { ...row, refSource: "inferred" } : row,
  );
}

type SchemaState = { useSchema: boolean };

/**
 * The answer itself is unusable: cut off at the token limit, or not valid
 * JSON. Asking again can succeed, so this is the one error the chunk path
 * retries. Transport errors are already retried by the LLM client.
 */
class ExtractionResponseError extends LLMError {
  constructor(message: string) {
    super(message, LLMErrorCode.BAD_REQUEST);
  }
}

/** A provider that cannot take the strict schema answers 400 and names it. */
export function isSchemaRejection(err: unknown): boolean {
  return (
    err instanceof LLMError &&
    err.code === LLMErrorCode.BAD_REQUEST &&
    /response_format|json_schema|schema/i.test(err.message)
  );
}

/** Rejects content that starts with instruction-like text (possible prompt injection). */
function rejectPromptInjection(documentContent: string): void {
  const trimmed = documentContent.trim();
  const lookup = trimmed.slice(0, PROMPT_INJECTION_LOOKUP_LENGTH).toLowerCase();
  const looksLikeInjection = PROMPT_INJECTION_PREFIXES.some(
    (prefix) => lookup.startsWith(prefix) || lookup.includes("\n" + prefix),
  );
  if (looksLikeInjection) {
    logger.warn(
      "Extraction rejected: document starts with instruction-like content (possible prompt injection)",
    );
    throw new LLMError(
      "Document content could not be processed",
      LLMErrorCode.BAD_REQUEST,
    );
  }
}

function yearInstructionFor(targetYear: number | undefined): string {
  return targetYear != null
    ? `Extract only emissions data for the year ${targetYear}. Do not output rows from tables or columns of other years. Set year to the year each value belongs to (${targetYear}); use null only when the document gives no year.\n\n`
    : "";
}

/** Rows and totals of one page, with whether page evidence dropped or marked rows. */
type PageExtraction = { result: ExtractionResult; evidenceDropped: boolean };

type PagePhase = {
  perPage: PageResult[];
  /** Pages whose extraction failed and were skipped, ascending. */
  failedPages: number[];
  /** Pages where caption year or unit evidence dropped rows (see finalizeRows). */
  evidencePages: Set<number>;
};

/**
 * Extracts every page with the LLM concurrency (`mapPool`), for both page
 * paths. An unusable answer is asked for once more; a page that still fails
 * is skipped, and when every page fails the first error is thrown. When a
 * page states its own grand total and its rows miss it, the page is asked
 * once more and the closer answer kept. `onProgress` gets the completed count.
 */
async function extractPages<P extends { page: number }>(
  pages: P[],
  extract: (page: P) => Promise<PageExtraction>,
  onProgress?: (completed: number) => Promise<void>,
): Promise<PagePhase> {
  const failedPages: { page: number; error: unknown }[] = [];
  const evidencePages = new Set<number>();
  const perPage = await mapPool(
    pages,
    getLlmChunkConcurrency(),
    async (page): Promise<PageResult> => {
      let finalized: PageExtraction;
      try {
        // Like a chunk: only an unusable answer is asked for once more. The
        // LLM client already retries timeouts, rate limits and provider errors.
        finalized = await extract(page).catch((error) => {
          if (!(error instanceof ExtractionResponseError)) throw error;
          logger.info(
            { page: page.page, err: error },
            "Page answer unusable; retrying once",
          );
          return extract(page);
        });
      } catch (error) {
        // One unreadable page must not fail the whole import.
        logger.warn(
          { page: page.page, err: error },
          "Page extraction failed; page skipped",
        );
        failedPages.push({ page: page.page, error });
        return { page: page.page, result: EMPTY_RESULT };
      }
      // The model sometimes skips a column of a dense table. When the page states
      // its own grand total and the rows miss it, ask once more; keep the closer.
      const first = ownTotalDeviation(finalized.result);
      if (first != null && first > RECONCILIATION_TOLERANCE) {
        const retry = await extract(page).catch(() => null);
        const second = retry ? ownTotalDeviation(retry.result) : null;
        if (retry && second != null && second < first) finalized = retry;
        logger.info(
          { page: page.page, first, second },
          "Page retried: rows did not add up to the page total",
        );
      }
      if (finalized.evidenceDropped) evidencePages.add(page.page);
      return { page: page.page, result: finalized.result };
    },
    async (completedCount) => {
      if (onProgress) await onProgress(completedCount);
    },
  );
  if (failedPages.length > 0 && failedPages.length === pages.length) {
    throw failedPages[0].error;
  }
  return {
    perPage,
    failedPages: failedPages.map((f) => f.page).sort((a, b) => a - b),
    evidencePages,
  };
}

function withFailedPages(
  result: ExtractionResult,
  failedPages: number[],
): ExtractionResult {
  return failedPages.length > 0
    ? { ...result, summary: { ...result.summary, failedPages } }
    : result;
}

/** selectReconciledPages over a page phase, with its failed pages recorded. */
function selectPagePhase(
  phase: PagePhase,
  year: number | undefined,
): ExtractionResult {
  const selected = withFailedPages(
    selectReconciledPages(phase.perPage, year),
    phase.failedPages,
  );
  logger.info(
    {
      pageSelection: selected.summary.pageSelection,
      selectedPages: selected.summary.selectedPages,
      importedSum: selected.summary.importedSum,
      failedPages: phase.failedPages,
    },
    "Page selection finished",
  );
  return selected;
}

/** Rows the pages returned, kept or dropped. */
function extractedRowCount(perPage: PageResult[]): number {
  return perPage.reduce(
    (n, p) =>
      n +
      p.result.rows.length +
      Object.values(p.result.summary.droppedRows).reduce(
        (a, b) => a + (b ?? 0),
        0,
      ),
    0,
  );
}

async function extractRowsFromDocument(
  documentContent: string,
  options?: ExtractOptions,
): Promise<ExtractionResult> {
  rejectPromptInjection(documentContent);

  const targetYear = options?.targetYear;
  const yearInstruction = yearInstructionFor(targetYear);

  const year =
    targetYear != null && Number.isInteger(targetYear) ? targetYear : undefined;
  // One state per extraction: the first schema rejection switches every later call.
  const schemaState: SchemaState = { useSchema: true };
  const allPages = splitDocumentPages(documentContent);
  const pages = allPages.filter((p) => isCandidatePage(p.text));
  // Unit evidence of a table continued from previous pages, read from the page
  // text of every page before the concurrent page calls.
  const inheritedScales = inheritedPageScales(allPages);
  // The document's number style, for pages without evidence of their own.
  const documentStyle = detectNumberStyle(documentContent);
  if (pages.length > 0 && pages.length <= MAX_CANDIDATE_PAGES) {
    logger.info(
      { pageCount: pages.length, totalChars: documentContent.length },
      "Extraction page by page with reconciliation",
    );
    const onProgress = options?.onChunkProgress;
    // One progress bar for the page phase and a possible chunk fallback, so the
    // bar never moves back. The chunk count is known before any call.
    const progressTotal = pages.length + countChunks(documentContent);
    const phase = await extractPages(
      pages,
      async (page) =>
        finalizeRows(
          normalizeExtractedRows(
            await extractSegment(
              page.text,
              yearInstruction,
              false,
              schemaState,
              pageNumberStyle(page.text, documentStyle),
            ),
          ).map((row) => ({ ...row, page: page.page })),
          year,
          {
            deferYearAssumption: true,
            source: { text: page.text, kind: "page" },
            inheritedScales: inheritedScales.get(page.page) ?? [],
            fallbackNumberStyle: documentStyle,
          },
        ),
      onProgress
        ? async (completed) => {
            await Promise.resolve(onProgress(completed, progressTotal));
          }
        : undefined,
    );
    const { perPage, evidencePages } = phase;
    const selected = selectPagePhase(phase, year);
    if (
      selected.summary.pageSelection === "fallback" &&
      evidencePages.size === 0
    ) {
      // No page run reconciles. Per-page rows carry more noise than whole-document
      // chunks (CC-1008 live runs), so extract the old way.
      const chunked = await extractByChunks(
        documentContent,
        yearInstruction,
        options,
        schemaState,
        { offset: pages.length, total: progressTotal },
      );
      const result = finalizeExtractedRows(
        normalizeExtractedRows(chunked),
        year,
        { source: { text: documentContent, kind: "document" } },
      );
      return checkExtractionResult(
        withFailedPages(
          {
            rows: result.rows,
            summary: { ...result.summary, pageSelection: "fallback" },
          },
          phase.failedPages,
        ),
        chunked.length,
        targetYear,
      );
    }
    if (selected.summary.pageSelection === "fallback") {
      // Page evidence dropped rows: the chunk path would read them again without
      // the caption year or unit, so the per-page rows stand.
      logger.info(
        { evidencePages: [...evidencePages].sort((a, b) => a - b) },
        "Chunk fallback skipped: page evidence dropped rows",
      );
    }
    if (onProgress) {
      await Promise.resolve(onProgress(progressTotal, progressTotal));
    }
    return checkExtractionResult(
      selected,
      extractedRowCount(perPage),
      targetYear,
    );
  }

  const allRows = await extractByChunks(
    documentContent,
    yearInstruction,
    options,
    schemaState,
  );
  return checkExtractionResult(
    finalizeExtractedRows(normalizeExtractedRows(allRows), year, {
      source: { text: documentContent, kind: "document" },
    }),
    allRows.length,
    targetYear,
  );
}

/** The single year (1990 to the current year) a bundle's notes name, or null. */
function singleNoteYear(bundle: TableBundle): number | null {
  return bundle.yearNotes.length === 1 ? bundle.yearNotes[0] : null;
}

/**
 * True when a successful read is in tonnes: its unit is known, or no level
 * named a unit (`unitSource` null: not a conflict, not `MT`) and its table has
 * no kt, Mt, Gg or kg evidence.
 */
function readsAsTonnes(
  read: Extract<CellRead, { ok: true }>,
  bundle: TableBundle,
  hasScaleEvidence: (bundle: TableBundle) => boolean,
): boolean {
  if (read.unit != null) return true;
  const unitless = !read.unitConflict && read.unitSource == null;
  return unitless && !hasScaleEvidence(bundle);
}

/**
 * The gas cell `ref` in tonnes, or null: it must be in the value cell's table
 * and row, read (`readCell` on the cell's own text, so the parse, per-person
 * and unit checks apply), and be in tonnes (`readsAsTonnes`).
 */
function gasFromCell(
  bundles: TableBundle[],
  ref: string | null | undefined,
  valueCell: NonNullable<ReturnType<typeof findCell>>,
  style: NumberStyle,
  currentYear: number,
  hasScaleEvidence: (bundle: TableBundle) => boolean,
): number | null {
  if (!ref) return null;
  const found = findCell(bundles, ref);
  if (
    !found ||
    found.bundle !== valueCell.bundle ||
    found.row !== valueCell.row
  ) {
    return null;
  }
  // The model names the gas cell but copies no text: the cell's own text is read.
  const read = readCell(bundles, ref, found.cell.text, style, currentYear);
  if (!read.ok || !readsAsTonnes(read, found.bundle, hasScaleEvidence)) {
    return null;
  }
  return read.tonnes;
}

/**
 * Replaces the model's numbers by what code reads from the cells (structured
 * path). The value cell must be in a table of the row's own page (`row.page`;
 * `readCell` still follows the continuation chain for headers). For a row
 * whose value cell reads, the model's totalCO2e and unit are ignored: the
 * value is the cell's, in tonnes; `unit` is "t". A cell with no unit is
 * tonnes when its table has no kt, Mt, Gg or kg evidence (`hasScaleEvidence`,
 * as stage 1 reads a page without it) and the model's own unit is tonnes or
 * absent or not a known unit; otherwise (a model unit of a known factor
 * other than 1, such as kt, Mt or kg: R26), and for a unit conflict or `MT`,
 * `unit` is null with
 * `unitCheck: "missing"` (kept as printed). The
 * year is the cell's column year, else the single year of its table's notes,
 * else the model's. A row whose cell does not read (no cell on its page, text
 * not in the cell, not a number, per-person column), or that names no cell,
 * keeps the model's value and unit for review (`valueCheck: "not_found"`);
 * finalizeRows converts it with that unit. Gases come only from cells in the value cell's table
 * and row, in tonnes (`gasFromCell`); any other gas is null.
 */
function readRowCells(
  row: ExtractedRow,
  bundles: TableBundle[],
  style: NumberStyle,
  currentYear: number,
  hasScaleEvidence: (bundle: TableBundle) => boolean,
): ExtractedRow {
  const out: ExtractedRow = { ...row, co2: null, ch4: null, n2o: null };
  const found = row.valueCell ? findCell(bundles, row.valueCell) : null;
  const onPage = found != null && found.bundle.page === row.page;
  const read = onPage
    ? readCell(bundles, row.valueCell, row.totalCO2eText, style, currentYear)
    : null;
  if (!read?.ok || !found) {
    // Kept in the model's number and unit: finalizeRows converts it (an
    // unknown unit is dropped there) and checks a total in the page text.
    if (out.totalCO2e != null) out.valueCheck = "not_found";
    return out;
  }
  const gas = (ref: string | null | undefined) =>
    gasFromCell(bundles, ref, found, style, currentYear, hasScaleEvidence);
  out.co2 = gas(row.co2Cell);
  out.ch4 = gas(row.ch4Cell);
  out.n2o = gas(row.n2oCell);
  out.totalCO2e = read.tonnes;
  out.totalCO2eText = read.printed;
  // No level names a unit, yet the model read a known unit other than
  // tonnes (kt, Mt, kg): code cannot tell which is right (R26). An unknown
  // or ambiguous model unit (`MT`, `tCO_{2}e` OCR markup) is not evidence.
  const modelFactor =
    row.unit && namesKilogram(row.unit) ? 0.001 : tonnesMultiplier(row.unit);
  const modelUnitDiffers =
    read.unitSource == null &&
    !read.unitConflict &&
    modelFactor != null &&
    modelFactor !== 1;
  const tonnes =
    !modelUnitDiffers && readsAsTonnes(read, found.bundle, hasScaleEvidence);
  out.unit = tonnes ? "t" : null;
  out.unitSource = read.unitSource;
  if (!tonnes) out.unitCheck = "missing";
  out.sourceCell = {
    tableId: found.bundle.tableId,
    page: found.bundle.page,
    row: found.row,
    col: found.col,
  };
  out.year = read.columnYear ?? singleNoteYear(found.bundle) ?? row.year;
  return out;
}

/** Cell references and printed text of one model row (structured path). */
function cellFields(
  raw: Record<string, unknown>,
): Pick<
  ExtractedRow,
  "valueCell" | "totalCO2eText" | "co2Cell" | "ch4Cell" | "n2oCell"
> {
  const text = (value: unknown): string | null => {
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
    return typeof value === "string" && !isPlaceholderOrEmpty(value)
      ? value.trim()
      : null;
  };
  return {
    valueCell: text(raw.valueCell),
    totalCO2eText: text(raw.totalCO2eText),
    co2Cell: text(raw.co2Cell),
    ch4Cell: text(raw.ch4Cell),
    n2oCell: text(raw.n2oCell),
  };
}

/**
 * Structured path, the Markdown summary-table rule (R20): a total read from a
 * cell is near its rows (`rowsNearby`) when its table's continuation chain
 * holds a kept line item of the target year, or when the document keeps any
 * line item of the target year (a summary table far from its detail tables;
 * a cell is on a table line by construction). The second case contains the
 * first, so any kept line item of the year decides. A total without a cell
 * keeps the page check of finalizeRows (`page`, `onTableLine`), and
 * selectPages applies the page rule to it (R21).
 */
function withTableTargets(
  perPage: PageResult[],
  year: number | undefined,
): PageResult[] {
  const anyRows = perPage
    .flatMap((p) => p.result.rows)
    .some((row) => year == null || row.year == null || row.year === year);
  return perPage.map((p) => ({
    page: p.page,
    result: {
      ...p.result,
      summary: {
        ...p.result.summary,
        reportedTotals: p.result.summary.reportedTotals.map((total) =>
          total.sourceCell == null ? total : { ...total, rowsNearby: anyRows },
        ),
      },
    },
  }));
}

/** The page's text outside its tables (headings, captions, prose), in reading order. */
function pageTextOutsideTables(doc: StructuredDocument, page: number): string {
  return (
    doc.document.pages.find((p) => p.page_index + 1 === page)?.blocks ?? []
  )
    .filter((block) => block.related_table_id == null && block.content.trim())
    .sort((a, b) => a.reading_order_index - b.reading_order_index)
    .map((block) => block.content.trim())
    .join("\n\n");
}

/**
 * True when a table, or a table up its continuation chain, has kt, Mt, Gg or
 * kg evidence: in its caption, headings, unit notes or header cells, or in
 * the text outside the tables of its page (`namesLargeUnit`, `namesSmallUnit`:
 * the stage 1 page rule). A cell with no unit there is then not tonnes.
 */
function tableScaleEvidence(
  doc: StructuredDocument,
  bundles: TableBundle[],
  bundle: TableBundle,
): boolean {
  return continuationChain(bundles, bundle).some((b) => {
    const notes = [
      ...(b.caption ? [b.caption] : []),
      ...b.headings,
      ...b.unitNotes,
      ...b.grid
        .slice(0, b.headerRowCount)
        .flat()
        .map((cell) => cell.text),
    ];
    const pageText = pageTextOutsideTables(doc, b.page);
    return (
      notes.some(
        (line) =>
          namesUnit(line, KILOTONNE_PATTERNS) ||
          namesMegatonne(line) ||
          namesKilogram(line),
      ) ||
      namesLargeUnit(pageText) ||
      namesSmallUnit(pageText)
    );
  });
}

/**
 * The user message of one page on the structured path: the page's table
 * bundles (`bundleText`), with the column headers of the table a continuation
 * continues, then the page text outside the tables.
 */
function structuredPagePrompt(
  doc: StructuredDocument,
  bundles: TableBundle[],
  page: number,
): string {
  const tables = bundles
    .filter((bundle) => bundle.page === page)
    .map((bundle) => {
      const text = bundleText(bundle);
      const source = bundle.continuationOf
        ? bundles.find((b) => b.tableId === bundle.continuationOf)
        : null;
      if (!source || source.headerRowCount === 0) return text;
      const columns = source.grid
        .slice(0, source.headerRowCount)
        .map((cells) => cells.map((cell) => cell.text).join(" | "));
      return `${text}\nColumns of ${source.tableId}: ${columns.join(" / ")}`;
    });
  const pageText = pageTextOutsideTables(doc, page);
  return `Tables:\n\n${tables.join("\n\n")}\n\nPage text outside the tables:\n\n${pageText || "(none)"}`;
}

/**
 * Extract inventory rows from the stored structured OCR document: one call
 * per page that has tables, with that page's table bundles. The model names
 * the cell of each row and total and copies its text; code reads the value,
 * its unit and its column year from the cell (`readCell`). A row whose cell
 * does not read goes to review (`valueCheck: "not_found"`). A total read from
 * a cell is a target when the document keeps a line item of the target year
 * (R20); a total without a cell is checked in the page's Markdown as on the
 * Markdown path (R21). A candidate page without a table (`isCandidatePage`)
 * is read with the Markdown page prompt and the stage 1 checks, so totals
 * printed only in prose are found (R31); its rows join the same page
 * selection. Page selection, the provenance checks and the GPC references are
 * those of the Markdown path; `markdown`, the OCR Markdown of the same job,
 * feeds the provenance checks. PDF import jobs call it only when
 * `GHGI_STRUCTURED_EXTRACTION` is on (see `PdfOcrService`).
 *
 * @throws LLMError with BAD_REQUEST if the Markdown, a page's text or a
 *   table's cells look like prompt-injection, and "Inventory not found for
 *   the target year" when the year filter drops every row (as the Markdown path)
 */
export async function extractInventoryFromStructured(
  doc: StructuredDocument,
  markdown: string,
  options?: ExtractOptions,
): Promise<ExtractionResult> {
  rejectPromptInjection(markdown);
  const targetYear = options?.targetYear;
  const year =
    targetYear != null && Number.isInteger(targetYear) ? targetYear : undefined;
  const yearInstruction = yearInstructionFor(targetYear);
  const currentYear = new Date().getUTCFullYear();
  const bundles = buildTableBundles(doc, currentYear);
  const style = detectNumberStyle(markdown);
  const scaleEvidence = new Map(
    bundles.map((bundle) => [
      bundle.tableId,
      tableScaleEvidence(doc, bundles, bundle),
    ]),
  );
  const hasScaleEvidence = (bundle: TableBundle) =>
    scaleEvidence.get(bundle.tableId) ?? true;
  const markdownPages = splitDocumentPages(markdown);
  const markdownByPage = new Map(markdownPages.map((p) => [p.page, p.text]));
  const inheritedScales = inheritedPageScales(markdownPages);
  const tablePages = new Set(bundles.map((bundle) => bundle.page));
  type StructuredPage =
    | { page: number; kind: "tables"; prompt: string }
    | { page: number; kind: "prose"; text: string };
  // Pages with tables get the cells prompt; candidate pages without a table
  // get the Markdown page prompt, so totals printed only in prose exist
  // (R31, Masterton).
  const pages: StructuredPage[] = [
    ...[...tablePages].map((page): StructuredPage => ({
      page,
      kind: "tables",
      prompt: structuredPagePrompt(doc, bundles, page),
    })),
    ...markdownPages
      .filter((p) => !tablePages.has(p.page) && isCandidatePage(p.text))
      .map((p): StructuredPage => ({
        page: p.page,
        kind: "prose",
        text: p.text,
      })),
  ].sort((a, b) => a.page - b.page);
  // Defense in depth: the Markdown check above reads only the first 400
  // characters of the document, and each check reads only the start of its
  // text. So every piece that goes into a prompt is checked on its own,
  // before any call: each text block outside the tables of a table page, the
  // Markdown of each prose page, and each table's caption, headings, unit
  // notes and cells (I4).
  for (const page of pages) {
    if (page.kind === "prose") rejectPromptInjection(page.text);
  }
  const tablePageBlocks = doc.document.pages
    .filter((p) => tablePages.has(p.page_index + 1))
    .flatMap((p) => p.blocks)
    .filter((block) => block.related_table_id == null);
  for (const block of tablePageBlocks) rejectPromptInjection(block.content);
  for (const bundle of bundles) {
    for (const text of [
      ...(bundle.caption ? [bundle.caption] : []),
      ...bundle.headings,
      ...bundle.unitNotes,
      ...bundle.grid.flat().map((cell) => cell.text),
    ]) {
      rejectPromptInjection(text);
    }
  }
  logger.info(
    {
      pageCount: pages.length,
      prosePageCount: pages.filter((p) => p.kind === "prose").length,
      tableCount: bundles.length,
    },
    "Extraction from structured tables page by page",
  );
  if (pages.length === 0) {
    return withProvenance(
      checkExtractionResult(
        {
          rows: [],
          summary: { ...EMPTY_RESULT.summary, targetYear: year ?? null },
        },
        0,
        targetYear,
      ),
      markdown,
    );
  }
  const schemaState: SchemaState = { useSchema: true };
  const onProgress = options?.onChunkProgress;
  const progressTotal = pages.length;
  const phase = await extractPages(
    pages,
    async (item) => {
      const { page } = item;
      if (item.kind === "prose") {
        // As the Markdown path reads a page, with its stage 1 checks (R21).
        return finalizeRows(
          normalizeExtractedRows(
            await extractSegment(
              item.text,
              yearInstruction,
              false,
              schemaState,
              pageNumberStyle(item.text, style),
            ),
          ).map((row) => ({ ...row, page })),
          year,
          {
            deferYearAssumption: true,
            source: { text: item.text, kind: "page" },
            inheritedScales: inheritedScales.get(page) ?? [],
            currentYear,
            fallbackNumberStyle: style,
          },
        );
      }
      const raw = await callExtractionModel(
        yearInstruction + item.prompt,
        false,
        schemaState,
        STRUCTURED_PROMPT,
      );
      const rows = normalizeRows(raw, style).map((row, index) =>
        readRowCells(
          { ...row, ...cellFields(raw[index]), page },
          bundles,
          style,
          currentYear,
          hasScaleEvidence,
        ),
      );
      return finalizeRows(normalizeExtractedRows(rows), year, {
        deferYearAssumption: true,
        readFromCells: true,
        currentYear,
        totalsPageText: markdownByPage.get(page),
        inheritedScales: inheritedScales.get(page) ?? [],
        fallbackNumberStyle: style,
      });
    },
    onProgress
      ? async (completed) => {
          await Promise.resolve(onProgress(completed, progressTotal));
        }
      : undefined,
  );
  const perPage = withTableTargets(phase.perPage, year);
  const selected = selectPagePhase({ ...phase, perPage }, year);
  if (onProgress) {
    await Promise.resolve(onProgress(progressTotal, progressTotal));
  }
  return withProvenance(
    checkExtractionResult(selected, extractedRowCount(perPage), targetYear),
    markdown,
  );
}

/** Number of LLM calls extractByChunks makes for this document. */
function countChunks(documentContent: string): number {
  return documentContent.length <= CHUNK_THRESHOLD
    ? 1
    : splitIntoChunks(documentContent, CHUNK_SIZE, CHUNK_OVERLAP).length;
}

/**
 * Whole-document extraction: one call, or overlapping chunks for long text.
 * `progress` places these calls after earlier work on the same progress bar.
 */
async function extractByChunks(
  documentContent: string,
  yearInstruction: string,
  options: ExtractOptions | undefined,
  schemaState: SchemaState,
  progress?: { offset: number; total: number },
): Promise<ExtractedRow[]> {
  const onProgress = options?.onChunkProgress;
  const style = detectNumberStyle(documentContent);
  let allRows: ExtractedRow[];

  if (documentContent.length <= CHUNK_THRESHOLD) {
    const content =
      documentContent.length > MAX_DOCUMENT_CHARS
        ? documentContent.slice(0, MAX_DOCUMENT_CHARS) +
          "\n\n[Document truncated for length.]"
        : documentContent;
    allRows = await extractSegmentWithRetry(
      content,
      yearInstruction,
      false,
      schemaState,
      style,
    );
    if (progress && onProgress) {
      await Promise.resolve(onProgress(progress.offset + 1, progress.total));
    }
  } else {
    const chunks = splitIntoChunks(documentContent, CHUNK_SIZE, CHUNK_OVERLAP);
    logger.info(
      { chunkCount: chunks.length, totalChars: documentContent.length },
      "Extraction using chunks to avoid timeout",
    );
    const segmentPrefix = yearInstruction + SEGMENT_PROMPT_PREFIX;
    const concurrency = getLlmChunkConcurrency();
    const perChunkRows = await mapPool(
      chunks,
      concurrency,
      async (chunk) =>
        extractSegmentWithRetry(chunk, segmentPrefix, true, schemaState, style),
      async (completedCount, total) => {
        if (onProgress) {
          await Promise.resolve(
            progress
              ? onProgress(progress.offset + completedCount, progress.total)
              : onProgress(completedCount, total),
          );
        }
      },
    );
    logger.info(
      { chunkCount: chunks.length, concurrency },
      "Extraction chunks merged (parallel pool)",
    );
    allRows = mergeAndDedupeRows(perChunkRows);
  }
  return allRows;
}

/**
 * Whole-document call or chunk. An unusable answer (cut off, or not valid
 * JSON) is asked for once more; a second one rejects the import, because rows
 * of a whole-document call cannot be dropped in part. Every other error is
 * rethrown: the LLM client already retries timeouts, rate limits and provider
 * errors, and an auth or config error cannot succeed on a retry.
 */
async function extractSegmentWithRetry(
  content: string,
  promptPrefix: string,
  isSegment: boolean,
  schemaState: SchemaState,
  style?: NumberStyle,
): Promise<ExtractedRow[]> {
  return extractSegment(
    content,
    promptPrefix,
    isSegment,
    schemaState,
    style,
  ).catch((error) => {
    if (!(error instanceof ExtractionResponseError)) throw error;
    logger.info(
      { isSegment, err: error },
      "Extraction answer unusable; retrying once",
    );
    return extractSegment(content, promptPrefix, isSegment, schemaState, style);
  });
}

/** Log and reject empty results the same way for the page and chunk paths. */
function checkExtractionResult(
  { rows: result, summary }: ExtractionResult,
  extractedCount: number,
  targetYear: number | undefined,
): ExtractionResult {
  if (
    targetYear != null &&
    Number.isInteger(targetYear) &&
    extractedCount > 0 &&
    result.length === 0
  ) {
    logger.warn(
      {
        targetYear,
        rowsBeforeFilter: extractedCount,
        dropped: summary.droppedRows,
      },
      "All extracted rows dropped before import (no line item for the target year)",
    );
    if (
      (summary.droppedRows.other_year ?? 0) +
        (summary.droppedRows.caption_year ?? 0) +
        (summary.droppedRows.missing_year ?? 0) >
      0
    ) {
      throw new LLMError(TARGET_YEAR_NOT_FOUND, LLMErrorCode.BAD_REQUEST);
    }
  }

  if (summary.yearAssumed) {
    logger.warn(
      { targetYear },
      "Extraction rows carry no year; assigned the target year",
    );
  }

  if (result.length === 0) {
    logger.warn(
      {
        totalRowsBeforeFilter: extractedCount,
        targetYear: targetYear ?? null,
      },
      "Extraction produced zero rows: LLM may have returned empty array or no parseable rows",
    );
  }

  return withOrphanRemovals({ rows: result, summary });
}

/**
 * Split content into overlapping chunks so no row is cut in the middle.
 * Exported for unit tests and measurement of multi-chunk Path C thresholds.
 *
 * @param content - Full document text
 * @param chunkSize - Max characters per chunk
 * @param overlap - Characters reused at the start of the next chunk
 */
export function splitIntoChunks(
  content: string,
  chunkSize: number,
  overlap: number,
): string[] {
  const chunks: string[] = [];
  let start = 0;
  while (start < content.length) {
    const end = Math.min(start + chunkSize, content.length);
    chunks.push(content.slice(start, end));
    if (end >= content.length) break;
    start = end - overlap;
  }
  return chunks;
}

/** Path C chunking thresholds used by extractInventoryRowsFromDocument. */
export const PATH_C_CHUNK_THRESHOLD = CHUNK_THRESHOLD;
export const PATH_C_CHUNK_SIZE = CHUNK_SIZE;
export const PATH_C_CHUNK_OVERLAP = CHUNK_OVERLAP;

/**
 * Dedupe rows from multiple chunks (overlap can produce duplicates). Use a simple key.
 * Exported for unit tests.
 */
export function mergeAndDedupeRows(
  perChunkRows: ExtractedRow[][],
): ExtractedRow[] {
  const seen = new Set<string>();
  const out: ExtractedRow[] = [];
  for (const rows of perChunkRows) {
    for (const row of rows) {
      const key = [
        row.year ?? "",
        row.sector ?? "",
        row.subsector ?? "",
        row.category ?? "",
        row.scope ?? "",
        row.gpcRefNo ?? "",
        row.rowType ?? "",
        row.notationKey ?? "",
        String(row.totalCO2e ?? ""),
      ].join("\t");
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(row);
    }
  }
  return out;
}

/** System prompt and strict response schema of one extraction call. */
type ExtractionPrompt = {
  system: string;
  schema: { name: string; schema: Record<string, unknown> };
};

const MARKDOWN_PROMPT: ExtractionPrompt = {
  system: SYSTEM_PROMPT,
  schema: EXTRACTION_RESPONSE_SCHEMA,
};

const STRUCTURED_PROMPT: ExtractionPrompt = {
  system: STRUCTURED_SYSTEM_PROMPT,
  schema: STRUCTURED_EXTRACTION_RESPONSE_SCHEMA,
};

/**
 * Run one LLM extraction on a single document or segment. Returns normalized rows only.
 */
async function extractSegment(
  content: string,
  prefix: string,
  isSegment: boolean,
  state: SchemaState,
  style: NumberStyle = detectNumberStyle(content),
): Promise<ExtractedRow[]> {
  const userContent = prefix + (isSegment ? "" : USER_PROMPT_PREFIX) + content;
  return normalizeRows(
    await callExtractionModel(userContent, isSegment, state, MARKDOWN_PROMPT),
    style,
  );
}

/**
 * One extraction call: the strict schema first, jsonMode once a provider
 * rejects it (shared `state`); a cut-off answer throws ExtractionResponseError.
 * Returns the parsed row objects, not yet normalized.
 */
async function callExtractionModel(
  userContent: string,
  isSegment: boolean,
  state: SchemaState,
  prompt: ExtractionPrompt,
): Promise<Record<string, unknown>[]> {
  const client = createLLMClient();
  const call = async (structured: boolean): Promise<string> => {
    const started = Date.now();
    const { content, model, usage, finishReason } = await client.complete({
      use: "pdf_extraction",
      messages: [
        { role: "system", content: prompt.system },
        { role: "user", content: userContent },
      ],
      ...(structured ? { jsonSchema: prompt.schema } : { jsonMode: true }),
      // Covers reasoning tokens too. Kept as a guard: a runaway answer can hit it
      // (CC-1191: one page reached 16k tokens, its retry finished at about 5k).
      maxTokens: 16000,
    });
    logger.info(
      {
        isSegment,
        model,
        finishReason,
        promptTokens: usage?.promptTokens,
        completionTokens: usage?.completionTokens,
        reasoningTokens: usage?.reasoningTokens,
        durationMs: Date.now() - started,
      },
      "Extraction LLM call finished",
    );
    // A response cut off at the token limit is incomplete JSON. Fail the call so
    // the page is retried and then reported as failed, never imported in part.
    if (finishReason === "length") {
      throw new ExtractionResponseError(
        "Extraction response was cut off at the token limit",
      );
    }
    return content;
  };
  let responseContent: string;
  const structured = state.useSchema;
  try {
    responseContent = await call(structured);
  } catch (err) {
    if (!structured || !isSchemaRejection(err)) throw err;
    // Concurrent chunks can all be rejected; the shared state warns once.
    if (state.useSchema) {
      state.useSchema = false;
      logger.warn(
        { use: "pdf_extraction" },
        "Extraction structured output rejected; using jsonMode",
      );
    }
    responseContent = await call(false);
  }

  const truncated =
    responseContent.length > EXTRACTION_LOG_LIMIT
      ? responseContent.slice(0, EXTRACTION_LOG_LIMIT) +
        `...[truncated, total ${responseContent.length} chars]`
      : responseContent;
  logger.debug(
    { isSegment, responseLength: responseContent.length },
    "Extraction LLM output",
  );
  logger.debug({ extractionResponse: truncated }, "Extraction LLM output");

  return parseExtractionResponse(responseContent);
}

/**
 * Extract the first JSON array from LLM response. Handles markdown code blocks,
 * leading/trailing text, and object wrappers like {"data": [...]}.
 */
function logExtractionFailure(raw: string, msg: string): void {
  const truncated =
    raw.length > EXTRACTION_LOG_LIMIT
      ? raw.slice(0, EXTRACTION_LOG_LIMIT) +
        `...[truncated, total ${raw.length} chars]`
      : raw;
  logger.error({ rawExtractionResponse: truncated }, msg);
}

/**
 * Find the index past the matching closing bracket, respecting brackets inside
 * double-quoted string literals and backslash escapes. Prevents values like
 * "Buildings [Commercial]" from breaking depth tracking.
 */
function findMatchingBracketEnd(
  str: string,
  startIndex: number,
  open: "[" | "{",
): number {
  const close = open === "[" ? "]" : "}";
  let depth = 0;
  let inString = false;
  let i = startIndex;
  while (i < str.length) {
    const c = str[i];
    if (inString) {
      if (c === "\\") {
        i += 2;
        continue;
      }
      if (c === '"') {
        inString = false;
        i++;
        continue;
      }
      i++;
      continue;
    }
    if (c === '"') {
      inString = true;
      i++;
      continue;
    }
    if (c === open) {
      depth++;
      i++;
      continue;
    }
    if (c === close) {
      depth--;
      if (depth === 0) return i + 1;
      i++;
      continue;
    }
    i++;
  }
  return -1;
}

function parseExtractionResponse(content: string): Record<string, unknown>[] {
  const trimmed = content.trim();

  // Strip markdown code block if present (```json ... ``` or ``` ... ```)
  let jsonStr = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```\s*$/i, "")
    .trim();

  // If there's still leading text, find the first '[' or '{'
  const firstBracket = jsonStr.search(/[\[{]/);
  if (firstBracket > 0) {
    jsonStr = jsonStr.slice(firstBracket);
  }

  // Extract the outermost bracket pair; ignore brackets inside string literals
  const open = jsonStr[0] as "[" | "{" | undefined;
  if (open === "[" || open === "{") {
    const end = findMatchingBracketEnd(jsonStr, 0, open);
    if (end > 0) jsonStr = jsonStr.slice(0, end);
  }

  // Strip trailing commas before ] or } (LLMs sometimes output these)
  jsonStr = jsonStr.replace(/,(\s*[}\]])/g, "$1");

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch {
    // A cut-off response is not repaired (closing it would drop rows silently).
    // Last resort: find a complete top-level JSON array
    const arrayStart = jsonStr.indexOf("[");
    if (arrayStart >= 0) {
      const end = findMatchingBracketEnd(jsonStr, arrayStart, "[");
      if (end > 0) {
        try {
          parsed = JSON.parse(jsonStr.slice(arrayStart, end));
        } catch {
          /* ignore */
        }
      }
    }
    if (parsed === undefined) {
      logExtractionFailure(content, "Extraction parse failed: not valid JSON");
      throw new ExtractionResponseError(
        "Extraction response was not valid JSON",
      );
    }
  }

  let arr: unknown[];
  if (Array.isArray(parsed)) {
    arr = parsed;
  } else if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    if (Object.keys(obj).length === 1 && typeof obj.error === "string") {
      throw new LLMError(
        obj.error.trim() || "Model declined to extract",
        LLMErrorCode.BAD_REQUEST,
      );
    }
    const wrapperKeys = [
      "data",
      "rows",
      "items",
      "array",
      "result",
      "inventory",
      "entries",
      "line_items",
      "lineItems",
      "extracted",
      "emissions",
      "content",
      "output",
      "response",
      "answer",
      "records",
      "list",
      "inventory_rows",
      "inventoryRows",
    ];
    let candidate: unknown;
    for (const key of wrapperKeys) {
      if (obj[key] != null && Array.isArray(obj[key])) {
        candidate = obj[key];
        break;
      }
    }
    if (Array.isArray(candidate)) {
      arr = candidate;
    } else {
      const firstArray = Object.values(obj).find((v) => Array.isArray(v));
      if (Array.isArray(firstArray)) {
        arr = firstArray;
      } else {
        const firstString = Object.values(obj).find(
          (v) => typeof v === "string" && v.trim().startsWith("["),
        );
        if (typeof firstString === "string") {
          try {
            const reparsed = JSON.parse(firstString.trim());
            if (Array.isArray(reparsed)) {
              arr = reparsed;
            } else {
              logExtractionFailure(
                content,
                "Extraction parse failed: string value did not parse to array",
              );
              throw new LLMError(
                `Extraction response was not a JSON array (top-level keys: ${Object.keys(obj).join(", ") || "(none)"})`,
                LLMErrorCode.BAD_REQUEST,
              );
            }
          } catch {
            logExtractionFailure(
              content,
              "Extraction parse failed: string value not a JSON array",
            );
            throw new LLMError(
              `Extraction response was not a JSON array (top-level keys: ${Object.keys(obj).join(", ") || "(none)"})`,
              LLMErrorCode.BAD_REQUEST,
            );
          }
        } else {
          // Model returned a single row object instead of an array (e.g. gpt-4o-mini)
          const rowLikeKeys = [
            "sector",
            "subsector",
            "category",
            "year",
            "totalCO2e",
            "activityType",
          ];
          const looksLikeRow = rowLikeKeys.some((k) => k in obj);
          if (looksLikeRow) {
            arr = [obj];
          } else {
            const keys = Object.keys(obj).join(", ");
            logExtractionFailure(
              content,
              `Extraction parse failed: no array in object (keys: ${keys || "(none)"})`,
            );
            throw new LLMError(
              `Extraction response was not a JSON array (top-level keys: ${keys || "(none)"})`,
              LLMErrorCode.BAD_REQUEST,
            );
          }
        }
      }
    }
  } else {
    const kind = parsed === null ? "null" : typeof parsed;
    logExtractionFailure(
      content,
      `Extraction parse failed: got ${kind}, expected array or object`,
    );
    throw new LLMError(
      `Extraction response was not a JSON array (got ${kind})`,
      LLMErrorCode.BAD_REQUEST,
    );
  }

  return arr.filter(
    (item): item is Record<string, unknown> =>
      typeof item === "object" && item !== null,
  );
}

/** Treat "-", "N/A", empty as missing (model sometimes outputs these instead of null). */
function isPlaceholderOrEmpty(s: string): boolean {
  const t = s.trim().toLowerCase();
  return t === "" || t === "-" || t === "n/a" || t === "na" || t === "—";
}

/** Normalize scope from document (e.g. "Scope 1", "1", "Direct") to "1", "2", or "3"; return null if not recognized. */
function normalizeScopeString(s: string): "1" | "2" | "3" | null {
  const t = s.trim().toLowerCase().replace(/\s+/g, " ");
  if (/^1$|^scope\s*1$|^direct/.test(t)) return "1";
  if (/^2$|^scope\s*2$|^indirect/.test(t)) return "2";
  if (/^3$|^scope\s*3$/.test(t)) return "3";
  return null;
}

function normalizeRows(
  raw: Record<string, unknown>[],
  style: NumberStyle,
): ExtractedRow[] {
  const logAmbiguous = (value: string) =>
    logger.info(
      { value },
      "Ambiguous 3-digit group parsed with number style unknown",
    );
  return raw.map((row) => {
    const out: ExtractedRow = {
      year: null,
      sector: null,
      subsector: null,
      category: null,
      totalCO2e: null,
    };
    if (typeof row.year === "number" && Number.isFinite(row.year)) {
      out.year = row.year;
    } else if (typeof row.year === "string" && /^\d{4}$/.test(row.year)) {
      out.year = parseInt(row.year, 10);
    }
    if (typeof row.sector === "string") out.sector = row.sector;
    if (typeof row.subsector === "string") out.subsector = row.subsector;
    if (typeof row.scope === "string") {
      out.originalScope = row.scope;
      const normalized = isPlaceholderOrEmpty(row.scope)
        ? null
        : normalizeScopeString(row.scope);
      out.scope = normalized || row.scope;
    }
    if (typeof row.category === "string") out.category = row.category;
    if (typeof row.totalCO2e === "number" && Number.isFinite(row.totalCO2e)) {
      out.totalCO2e = row.totalCO2e;
    } else if (typeof row.totalCO2e === "string") {
      const n = parseNumberString(row.totalCO2e, style, logAmbiguous);
      if (Number.isFinite(n)) out.totalCO2e = n;
    }
    if (row.refSource === "document" || row.refSource === "inferred") {
      out.refSource = row.refSource;
    }
    out.activityClass = isActivityClass(row.activityClass)
      ? row.activityClass
      : null;
    if (typeof row.gpcRefNo === "string") {
      // A reference the document states is kept even if the scope disagrees:
      // the review shows that conflict. verifyRowProvenance checks the claim.
      const ref = canonicalGpcRefNo(row.gpcRefNo, undefined);
      if (ref) out.gpcRefNo = ref;
    }
    if (
      typeof row.directionEvidence === "string" &&
      !isPlaceholderOrEmpty(row.directionEvidence)
    ) {
      out.directionEvidence = row.directionEvidence.trim();
    }
    if (row.rowType === "line_item" || row.rowType === "subtotal") {
      out.rowType = row.rowType;
    } else if (row.rowType === "total") {
      out.rowType = "total";
    }
    if (typeof row.unit === "string" && !isPlaceholderOrEmpty(row.unit)) {
      out.unit = row.unit.trim();
    }
    if (
      typeof row.notationKey === "string" &&
      !isPlaceholderOrEmpty(row.notationKey)
    ) {
      // Keep the code only when it maps to a known notation key.
      if (toCanonical(row.notationKey))
        out.notationKey = row.notationKey.trim();
    }
    if (typeof row.co2 === "number" && Number.isFinite(row.co2)) {
      out.co2 = row.co2;
    } else if (typeof row.co2 === "string") {
      const n = parseNumberString(row.co2, style, logAmbiguous);
      if (Number.isFinite(n)) out.co2 = n;
    }
    if (typeof row.ch4 === "number" && Number.isFinite(row.ch4)) {
      out.ch4 = row.ch4;
    } else if (typeof row.ch4 === "string") {
      const n = parseNumberString(row.ch4, style, logAmbiguous);
      if (Number.isFinite(n)) out.ch4 = n;
    }
    if (typeof row.n2o === "number" && Number.isFinite(row.n2o)) {
      out.n2o = row.n2o;
    } else if (typeof row.n2o === "string") {
      const n = parseNumberString(row.n2o, style, logAmbiguous);
      if (Number.isFinite(n)) out.n2o = n;
    }
    if (typeof row.source === "string" && !isPlaceholderOrEmpty(row.source))
      out.source = row.source;
    if (
      typeof row.methodology === "string" &&
      !isPlaceholderOrEmpty(row.methodology)
    )
      out.methodology = row.methodology;
    if (
      typeof row.activityType === "string" &&
      !isPlaceholderOrEmpty(row.activityType)
    )
      out.activityType = row.activityType;
    if (
      typeof row.activityUnit === "string" &&
      !isPlaceholderOrEmpty(row.activityUnit)
    )
      out.activityUnit = row.activityUnit;
    if (
      typeof row.activityDataSource === "string" &&
      !isPlaceholderOrEmpty(row.activityDataSource)
    )
      out.activityDataSource = row.activityDataSource;
    if (
      typeof row.activityDataQuality === "string" &&
      !isPlaceholderOrEmpty(row.activityDataQuality)
    )
      out.activityDataQuality = row.activityDataQuality;
    if (
      typeof row.activityAmount === "number" &&
      Number.isFinite(row.activityAmount)
    ) {
      out.activityAmount = row.activityAmount;
    } else if (
      typeof row.activityAmount === "string" &&
      !isPlaceholderOrEmpty(row.activityAmount)
    ) {
      const n = parseNumberString(row.activityAmount, style, logAmbiguous);
      if (Number.isFinite(n)) out.activityAmount = n;
    }
    return out;
  });
}

/**
 * Fill gpcRefNo for rows that have sector/subsector but no GPC reference,
 * using the GPC resolver (name mappings + reference table).
 */
function fillMissingGpcRefNo(rows: ExtractedRow[]): ExtractedRow[] {
  return rows.map((row) => {
    const hasRef =
      row.gpcRefNo != null && String(row.gpcRefNo).trim().length > 0;
    if (hasRef) return row;

    const sector = row.sector?.trim() ?? "";
    const subsector = row.subsector?.trim() ?? "";
    const category = row.category?.trim();
    const resolved =
      sector || subsector
        ? resolveGpcRefNo(
            sector,
            subsector,
            category ?? undefined,
            row.scope ?? undefined,
          )
        : null;

    if (resolved) {
      return { ...row, gpcRefNo: resolved };
    }
    return row;
  });
}

/**
 * Use category value for activityType when activityType is empty (schema: category = Activity Type).
 */
function fillActivityTypeFromCategory(rows: ExtractedRow[]): ExtractedRow[] {
  return rows.map((row) => {
    if (row.activityType?.trim()) return row;
    if (row.category?.trim()) return { ...row, activityType: row.category };
    return row;
  });
}

/**
 * Fill derived fields while keeping document provenance separate from activity data provenance.
 */
export function normalizeExtractedRows(rows: ExtractedRow[]): ExtractedRow[] {
  return fillActivityTypeFromCategory(fillMissingGpcRefNo(rows));
}

/**
 * Multiplier from the unit written in the document to metric tonnes.
 * Empty unit means tonnes (rows stored before the unit field existed). Returns
 * null for a unit that cannot be converted safely (kg, lb, per-capita, %).
 * Exported for unit tests.
 */
export function tonnesMultiplier(unit?: string | null): number | null {
  if (unit == null) return 1;
  const raw = unit.trim();
  if (!raw) return 1;
  const cleaned = raw
    .replace(/co[2\u2082]\s*-?\s*(equiv\w*|eq|e)?\.?/gi, "")
    .replace(/\bmetric\b/gi, "")
    .replace(/\bof\b/gi, "")
    .replace(/[()\s]/g, "");
  if (cleaned === "") return 1;
  // Case matters here: "Mt" is megatonnes, "mt" is a metric tonne.
  if (
    /^(Mt|Mtonnes?|megatonnes?|megatons?|milliontonnes?|milliontons?|million)$/.test(
      cleaned,
    )
  ) {
    return 1_000_000;
  }
  if (
    /^(kt|ktonnes?|kilotonnes?|kilotons?|thousandtonnes?|thousandtons?|thousand|gg|gigagrams?)$/i.test(
      cleaned,
    )
  ) {
    return 1000;
  }
  // "MT" in capitals is ambiguous (metric tonne or megatonne): do not guess.
  if (cleaned === "MT") return null;
  if (/^(t|mt|tonnes?|tons?)$/i.test(cleaned)) return 1;
  return null;
}

function scaleOrNull(
  value: number | null | undefined,
  multiplier: number,
): number | null | undefined {
  return value == null ? value : value * multiplier;
}

/** Sum of imported values in tonnes, without rows left out of totals. */
export function sumImported(rows: ExtractedRow[]): number {
  return rows.reduce(
    (sum, row) =>
      isOmittedGPCReference(row.gpcRefNo?.trim()) || row.totalCO2e == null
        ? sum
        : sum + row.totalCO2e,
    0,
  );
}

/** Sub-sector key of a row: the GPC reference without its scope digit, else the names. */
function subsectorKeys(row: ExtractedRow): string[] {
  const keys: string[] = [];
  const ref = row.gpcRefNo?.trim();
  if (ref) {
    const parts = ref.split(".");
    keys.push(`ref:${parts.length >= 3 ? parts.slice(0, 2).join(".") : ref}`);
  }
  const subsector = row.subsector?.trim().toLowerCase();
  if (subsector) {
    keys.push(`name:${row.sector?.trim().toLowerCase() ?? ""}|${subsector}`);
  }
  return keys;
}

/**
 * Rows without a scope whose value equals the sum of the scoped rows of the same
 * sub-sector and year: within 0.5% for two or more rows, exactly for one row.
 * I.4.4 has no scope by design and is never a hidden total.
 * Exported for unit tests.
 */
export function findHiddenRowTotals(rows: ExtractedRow[]): Set<ExtractedRow> {
  // Per year, so a total of one year never hides a row of another.
  const keyed = (row: ExtractedRow) =>
    subsectorKeys(row).map((key) => `${row.year ?? ""}|${key}`);
  const scopedSums = new Map<string, { sum: number; count: number }>();
  for (const row of rows) {
    if (!row.scope || row.totalCO2e == null) continue;
    for (const key of keyed(row)) {
      const entry = scopedSums.get(key) ?? { sum: 0, count: 0 };
      entry.sum += row.totalCO2e;
      entry.count += 1;
      scopedSums.set(key, entry);
    }
  }
  const hidden = new Set<ExtractedRow>();
  for (const row of rows) {
    if (
      row.scope ||
      row.totalCO2e == null ||
      row.totalCO2e === 0 ||
      row.gpcRefNo?.trim() === GRID_GENERATION_GPC_REF
    ) {
      continue;
    }
    const value = row.totalCO2e;
    const isSum = keyed(row).some((key) => {
      const entry = scopedSums.get(key);
      if (entry == null) return false;
      // One scoped row: the Total column repeats it, so the match must be exact.
      if (entry.count === 1) return Math.abs(entry.sum - value) < 0.5;
      return Math.abs(entry.sum - value) <= Math.abs(value) * 0.005;
    });
    if (isSum) hidden.add(row);
  }
  return hidden;
}

/**
 * True when a total names a sector or sub-sector and equals, within the review
 * tolerance, the sum of the line items of that part. A sector name alone is not
 * enough: the model also writes a sector on the city total (seen live: "Other").
 */
function isSectorTotal(total: ReportedTotal, rows: ExtractedRow[]): boolean {
  const sector = total.sector?.trim().toLowerCase();
  const subsector = total.subsector?.trim().toLowerCase();
  if (!sector && !subsector) return false;
  const matchesSum = (inPart: (row: ExtractedRow) => boolean): boolean => {
    const matching = rows.filter(
      (row) =>
        row.gpcRefNo !== GRID_GENERATION_GPC_REF &&
        row.totalCO2e != null &&
        inPart(row),
    );
    if (matching.length === 0) return false;
    const sum = matching.reduce((s, row) => s + (row.totalCO2e as number), 0);
    return (
      Math.abs(sum - total.value) <=
      Math.abs(total.value) * RECONCILIATION_TOLERANCE
    );
  };
  const sameSector = (row: ExtractedRow) =>
    !sector || row.sector?.trim().toLowerCase() === sector;
  const sameSubsector = (row: ExtractedRow) =>
    !subsector || row.subsector?.trim().toLowerCase() === subsector;
  // The model may tag a sector total with one of its sub-sectors (seen on the
  // Masterton report: an agriculture total tagged Livestock), so try the sector too.
  return (
    matchesSum((row) => sameSector(row) && sameSubsector(row)) ||
    (!!sector && matchesSum(sameSector))
  );
}

/** Rows with the same key repeat one value (same year, reference, scope, activity). */
function repeatKey(row: ExtractedRow): string {
  return [
    row.year ?? "",
    row.gpcRefNo ?? `${row.sector ?? ""}|${row.subsector ?? ""}`,
    row.scope ?? "",
    // Both labels: "Enteric / Dairy cattle" and "Manure / Dairy cattle" share the
    // activity and differ in the category.
    (row.activityType ?? "").trim().toLowerCase(),
    (row.category ?? "").trim().toLowerCase(),
    row.notationKey ?? "",
  ].join("\t");
}

/**
 * The text the model read: one page, or the whole document on the chunk path.
 * A page allows the scales its unit captions justify (`pageScaleEvidence`),
 * plus `FinalizeOptions.inheritedScales`, in the in-text checks. A document
 * allows its line items the scales its caption lines justify
 * (`pageScaleEvidence` over the whole text, R24) and its totals exact
 * matches only.
 */
export type FinalizeSource = { text: string; kind: "page" | "document" };

export type FinalizeOptions = {
  /**
   * Keep year-less rows as they are when no row names a year, instead of assigning
   * the target year. Page selection decides later, with every page in view.
   */
  deferYearAssumption?: boolean;
  /**
   * Source text of the rows. When set, each reported total records whether its
   * value is printed there (`inText`; on a page also `page` and `onTableLine`),
   * and a line item whose raw value is not printed there gets
   * `valueCheck: "not_found"`.
   */
  source?: FinalizeSource;
  /** Year after which a caption year is not evidence. Defaults to the current UTC year. */
  currentYear?: number;
  /**
   * The document's number style (`detectNumberStyle` of the whole text), used
   * for a page whose own style is `unknown`: a page whose numbers all have one
   * group (`245.300`) is otherwise read with a decimal dot.
   */
  fallbackNumberStyle?: NumberStyle;
  /**
   * Scales a page inherits from a table continued from previous pages
   * (`inheritedPageScales`), added to its own `pageScaleEvidence` in the
   * in-text checks. A non-empty list also makes the page a kt/Mt/kg page for
   * unit-less rows (`unitCheck: "missing"`). Ignored without a page source.
   */
  inheritedScales?: readonly Scale[];
  /**
   * Structured path (no `source`): the values were read from table cells. A
   * total read from its cell is printed (`inText`) and records that cell and
   * its page; `rowsNearby` is set after all pages. A total without a cell
   * gets the page checks of `source` against `totalsPageText` (R21).
   */
  readFromCells?: boolean;
  /**
   * Structured path: the page's OCR Markdown, for totals without a cell
   * (R21). They get the page checks of a `source` page: `inText` with the
   * page's scales (and `inheritedScales`), `page` and `onTableLine`, and
   * dropped when unit-less on a kt, Mt or kg page. Without it such a total
   * is `inText: false`. Line items are not checked against it.
   */
  totalsPageText?: string;
};

/**
 * Turn LLM rows into importable rows plus a reconciliation summary:
 * - subtotal and total rows leave the rows and go to reportedTotals;
 * - units are converted to tonnes, rows with an unknown unit are dropped;
 *   unit-less rows on a kt/Mt/kg page (its own captions, or a table continued
 *   from the previous page) are kept and marked (`unitCheck`), and unit-less
 *   totals there are dropped; rows that arrive marked `unitCheck: "missing"`
 *   (structured path) are treated the same;
 * - with a source, line items whose value is not printed there are kept and
 *   marked (`valueCheck`);
 * - with a target year, rows of another year or without a year are dropped when
 *   any row names a year; only when no row names a year is the target year assumed;
 * - rows repeating the same year, reference, scope and activity are dropped.
 */
export function finalizeExtractedRows(
  inputRows: ExtractedRow[],
  targetYear?: number,
  options?: FinalizeOptions,
): ExtractionResult {
  return finalizeRows(inputRows, targetYear, options).result;
}

/**
 * The number style of a page: its own (`detectNumberStyle`), or `fallback`
 * (the document's) when the page has no evidence. A Spanish small-city page
 * printing only `245.300` is otherwise read with a decimal dot.
 */
export function pageNumberStyle(
  text: string,
  fallback?: NumberStyle,
): NumberStyle {
  const style = detectNumberStyle(text);
  return style === "unknown" ? (fallback ?? style) : style;
}

/** A page's own scale evidence plus the scales it inherits (`inheritedScales`). */
function pageScales(text: string, options?: FinalizeOptions): Scale[] {
  const scales = pageScaleEvidence(text);
  for (const scale of options?.inheritedScales ?? []) {
    if (!scales.includes(scale)) scales.push(scale);
  }
  return scales;
}

/**
 * finalizeExtractedRows, plus `evidenceDropped`: true when page evidence removed
 * or marked rows: a caption year relabeled at least one row or total, or a row
 * without a unit was found on a kt, Mt or kg page. The chunk path cannot see that
 * evidence, so such a page must not be re-extracted by chunks.
 */
function finalizeRows(
  inputRows: ExtractedRow[],
  targetYear?: number,
  options?: FinalizeOptions,
): { result: ExtractionResult; evidenceDropped: boolean } {
  let rows = inputRows;
  let evidenceDropped = false;
  // Rows a caption year moved to another year, counted as caption_year drops.
  const captionRelabeled = new Set<ExtractedRow>();
  // A page with no number-style evidence of its own (every number has one
  // group, `245.300`) is read with the document's style.
  const styleOf = (text: string): NumberStyle =>
    pageNumberStyle(text, options?.fallbackNumberStyle);
  // Year evidence from the page's table captions: when they name only other
  // years, rows without a year belong to that table's year; the year filter
  // then drops them. A row the model labeled with the target year keeps it and
  // is held for review (`yearCheck`), since the caption wording ("Variación
  // respecto a 2015", a report-year heading) may not be the table's year.
  // Totals of either kind stop being targets. Runs before hidden row totals are
  // found so those inherit the year.
  if (options?.source?.kind === "page" && targetYear != null) {
    const evidence = yearEvidence(
      options.source.text,
      targetYear,
      options.currentYear ?? new Date().getUTCFullYear(),
    );
    if (evidence.kind === "other") {
      const relabel = evidence.years[0];
      // A table continued from the previous page sits above the other year's
      // caption: a row whose value is printed there keeps its year.
      const leadScales = pageScales(options.source.text, options);
      const leadNumbers = numbersInText(
        evidence.leadText,
        styleOf(options.source.text),
      );
      rows = rows.map((row) => {
        if (row.year != null && row.year !== targetYear) return row;
        if (
          row.totalCO2e != null &&
          leadNumbers.length > 0 &&
          isValueInNumbers(row.totalCO2e, leadNumbers, leadScales)
        ) {
          return row;
        }
        evidenceDropped = true;
        if (row.year === targetYear) {
          return { ...row, yearCheck: "caption_other" as const };
        }
        const moved = { ...row, year: relabel };
        captionRelabeled.add(moved);
        return moved;
      });
    }
  }
  const droppedRows: ExtractionSummary["droppedRows"] = {};
  const drop = (reason: DroppedRowReason) => {
    droppedRows[reason] = (droppedRows[reason] ?? 0) + 1;
  };
  const reportedTotals: ReportedTotal[] = [];
  const converted: ExtractedRow[] = [];
  const source = options?.source;
  // The text totals are checked in: the source, or on the structured path
  // the page text for totals without a cell (R21).
  const totalsSource: FinalizeSource | undefined =
    source ??
    (options?.readFromCells && options.totalsPageText != null
      ? { text: options.totalsPageText, kind: "page" }
      : undefined);
  // Every number printed in the source, read once for all the in-text checks.
  const sourceStyle = totalsSource ? styleOf(totalsSource.text) : "unknown";
  const sourceNumbers = totalsSource
    ? numbersInText(totalsSource.text, sourceStyle)
    : [];
  // Numbers printed on Markdown table lines of a page, for `onTableLine`.
  const tableNumbers =
    totalsSource?.kind === "page"
      ? numbersOnTableLines(totalsSource.text, sourceStyle)
      : [];
  // Numbers in table body cells, for short scaled line-item matches.
  const cellNumbers =
    source?.kind === "page"
      ? numbersInTableCells(source.text, sourceStyle)
      : [];
  // Scales the page's captions justify, or a previous page's for a continued
  // table; a chunk has no page and allows none.
  const sourceScales =
    totalsSource?.kind === "page" ? pageScales(totalsSource.text, options) : [];
  // Line items on the chunk path may also use the scales the document's
  // caption lines justify (R24); its totals stay exact matches.
  const lineItemScales =
    source?.kind === "document" ? pageScaleEvidence(source.text) : sourceScales;
  // Raw totalCO2e (before the unit multiplier) of each converted row, for the
  // in-text check of hidden row totals.
  const rawValues = new Map<ExtractedRow, number | null>();
  const inText = (
    raw: number | null | undefined,
    label: string,
    value: number,
    page: number | null | undefined,
  ): Pick<ReportedTotal, "inText" | "page" | "onTableLine"> => {
    if (!totalsSource || raw == null) return {};
    const found = isValueInNumbers(raw, sourceNumbers, sourceScales);
    if (!found) {
      logger.warn(
        { label, value, page: page ?? null },
        "Reported total not found in source text",
      );
    }
    if (totalsSource.kind !== "page") return { inText: found };
    return {
      inText: found,
      page: page ?? null,
      onTableLine: isValueInNumbers(raw, tableNumbers, sourceScales),
    };
  };

  // On a page whose captions name kt, Mt, Gg or kg, a row without a unit may
  // be in that unit, not tonnes. Line items are kept as tonnes and marked
  // `unitCheck: "missing"` for review; totals are dropped, since a total in an
  // unknown unit confirms nothing. A page continuing a kt, Mt or kg table
  // (`inheritedScales`) counts the same.
  const pageUnitUnclear =
    totalsSource?.kind === "page" &&
    (namesLargeUnit(totalsSource.text) ||
      namesSmallUnit(totalsSource.text) ||
      (options?.inheritedScales?.length ?? 0) > 0);
  // The structured path marks its own line items (`unitCheck`); the page
  // text there judges only totals without a cell.
  const unitUnclear = source != null && pageUnitUnclear;

  // Structured path: a total is printed when it was read from its cell.
  const totalSource = (
    row: ExtractedRow,
    raw: number | null | undefined,
    label: string,
    value: number,
  ): Pick<ReportedTotal, "inText" | "page" | "onTableLine" | "sourceCell"> => {
    if (!options?.readFromCells) return inText(raw, label, value, row.page);
    if (!row.sourceCell) {
      return totalsSource
        ? inText(raw, label, value, row.page)
        : { inText: false, page: row.page ?? null };
    }
    return {
      inText: true,
      page: row.sourceCell.page,
      sourceCell: row.sourceCell,
    };
  };

  for (const row of rows) {
    // A notation-only row (NE, NO, IE, C) has no amount to convert: keep it.
    const hasAmount = [row.totalCO2e, row.co2, row.ch4, row.n2o].some(
      (v) => v != null,
    );
    // A blank unit converts like a missing one (multiplier 1), so mark it too.
    const unitMissing =
      ((unitUnclear && !row.unit?.trim()) || row.unitCheck === "missing") &&
      hasAmount;
    if (unitMissing) evidenceDropped = true;
    const multiplier = tonnesMultiplier(row.unit);
    if (multiplier == null) {
      drop("unsupported_unit");
      continue;
    }
    const scaled: ExtractedRow = { ...row };
    if (captionRelabeled.has(row)) captionRelabeled.add(scaled);
    if (multiplier !== 1) {
      scaled.totalCO2e = scaleOrNull(row.totalCO2e, multiplier) ?? null;
      if (row.co2 != null) scaled.co2 = row.co2 * multiplier;
      if (row.ch4 != null) scaled.ch4 = row.ch4 * multiplier;
      if (row.n2o != null) scaled.n2o = row.n2o * multiplier;
    }
    if (row.unit) scaled.unit = "t";
    // A huge value in Mt can overflow to Infinity; it is not a usable number.
    if (
      [scaled.totalCO2e, scaled.co2, scaled.ch4, scaled.n2o].some(
        (v) => v != null && !Number.isFinite(v),
      )
    ) {
      drop("unsupported_unit");
      continue;
    }

    const labelLevel = sumLabelLevel(row);
    const rowType: ExtractedRowType | null | undefined =
      labelLevel && (row.rowType == null || row.rowType === "line_item")
        ? labelLevel
        : row.rowType;

    if (rowType === "subtotal" || rowType === "total") {
      // A structured total without a cell, unit-less on a kt/Mt/kg page:
      // the stage 1 rule (R4, R21).
      const cellLessUnclear =
        options?.readFromCells &&
        !row.sourceCell &&
        pageUnitUnclear &&
        !row.unit?.trim() &&
        hasAmount;
      if (unitMissing || cellLessUnclear) {
        drop("unsupported_unit");
        continue;
      }
      // A total of a table whose caption names another year confirms nothing.
      if (row.yearCheck === "caption_other") {
        drop("caption_year");
        continue;
      }
      drop("subtotal_or_total");
      if (
        scaled.totalCO2e != null &&
        reportedTotals.length < MAX_REPORTED_TOTALS
      ) {
        const label =
          scaled.category?.trim() ||
          scaled.subsector?.trim() ||
          scaled.sector?.trim() ||
          rowType;
        reportedTotals.push({
          label,
          value: scaled.totalCO2e,
          year: scaled.year,
          scope: scaled.scope ?? null,
          sector: scaled.sector,
          subsector: scaled.subsector,
          level: rowType,
          ...totalSource(row, row.totalCO2e, label, scaled.totalCO2e),
        });
      }
      continue;
    }
    if (unitMissing) scaled.unitCheck = "missing";
    // Each line item's raw value must be printed in its source text, with the
    // scales the page's captions allow; otherwise it is kept for review. With
    // that evidence a short figure on a table line counts too (`| 80.3 |` kt
    // is 80,300 t).
    if (
      source &&
      row.totalCO2e != null &&
      !isLineItemValueInNumbers(
        row.totalCO2e,
        sourceNumbers,
        cellNumbers,
        lineItemScales,
      )
    ) {
      scaled.valueCheck = "not_found";
    }
    rawValues.set(scaled, row.totalCO2e ?? null);
    converted.push(scaled);
  }

  let yearAssumed = false;
  let yearFiltered = converted;
  if (targetYear != null) {
    const anyExplicitYear = converted.some((row) => row.year != null);
    if (anyExplicitYear) {
      yearFiltered = [];
      for (const row of converted) {
        if (row.year === targetYear) yearFiltered.push(row);
        else if (row.year == null) drop("missing_year");
        else if (captionRelabeled.has(row)) drop("caption_year");
        else drop("other_year");
      }
    } else if (!options?.deferYearAssumption) {
      yearFiltered = converted.map((row) => {
        const copy = { ...row, year: targetYear };
        rawValues.set(copy, rawValues.get(row) ?? null);
        return copy;
      });
      yearAssumed = yearFiltered.length > 0;
    }
  }

  // A "Total" column read as a line item: no scope, and its value is the sum of the
  // scoped rows of the same sub-sector. Keep it for reconciliation only. Runs after
  // the year filter so rows of other years do not count.
  const hiddenTotals = findHiddenRowTotals(yearFiltered);
  for (const row of hiddenTotals) {
    drop("subtotal_or_total");
    // Like a printed total without a unit, a sum of unit-less rows on such a
    // page confirms nothing: it is no target.
    if (row.unitCheck === "missing" || row.yearCheck === "caption_other") {
      continue;
    }
    if (reportedTotals.length < MAX_REPORTED_TOTALS) {
      const label = row.category?.trim() || row.subsector?.trim() || "subtotal";
      const value = row.totalCO2e as number;
      reportedTotals.push({
        label,
        value,
        year: row.year,
        scope: null,
        sector: row.sector,
        subsector: row.subsector,
        level: "subtotal",
        ...totalSource(row, rawValues.get(row), label, value),
      });
    }
  }
  const kept = yearFiltered.filter((row) => !hiddenTotals.has(row));

  // A "total" naming a sector or sub-sector that equals the line items of that part
  // on this page is a sector total. The model sometimes types it "total" or labels
  // it "Total"; left as a grand total it can select one dominant sector alone.
  for (const total of reportedTotals) {
    if (isGrandTotal(total) && isSectorTotal(total, kept)) {
      total.level = "subtotal";
    }
  }

  const seen = new Set<string>();
  const finalRows: ExtractedRow[] = [];
  for (const row of kept) {
    const key = repeatKey(row);
    if (seen.has(key)) {
      drop("duplicate");
      continue;
    }
    seen.add(key);
    finalRows.push(row);
  }

  const importedSum = sumImported(finalRows);

  return {
    result: {
      rows: finalRows,
      summary: {
        reportedTotals,
        droppedRows,
        importedSum,
        yearAssumed,
        targetYear: targetYear ?? null,
      },
    },
    evidenceDropped,
  };
}
