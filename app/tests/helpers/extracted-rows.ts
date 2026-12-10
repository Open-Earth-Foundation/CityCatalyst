import type { ExtractedRow } from "@/backend/InventoryExtractionService";

export const extractedRow = (
  gpcRefNo: string | null,
  scope: string | null,
  totalCO2e: number | null,
  extra: Partial<ExtractedRow> = {},
): ExtractedRow => ({
  year: 2021,
  sector: "Stationary Energy",
  subsector: "Residential Buildings",
  category: null,
  totalCO2e,
  scope,
  gpcRefNo,
  ...extra,
});

/** A city-wide total row has no sector or sub-sector. */
export const CITY = { sector: null, subsector: null };

export const cityTotal = (
  value: number,
  category = "BASIC+",
  year: number | null = 2021,
): ExtractedRow =>
  extractedRow(null, null, value, {
    ...CITY,
    rowType: "total",
    category,
    year,
  });

const numbers = Array.from(
  { length: 10 },
  (_, i) => `${100 + i},${100 + i}`,
).join(" ");
export const candidatePage = (n: number, title: string) =>
  `<!-- page: ${n} -->\n${title}\n${numbers}\n`;
