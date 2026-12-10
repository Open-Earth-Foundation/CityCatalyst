import type {
  KeyFile,
  KeyRow,
} from "@/backend/ingestion-benchmark/answer-keys";
import type { StoredValue } from "@/backend/ingestion-benchmark/score";

export const keyRow = (partial: Partial<KeyRow> = {}): KeyRow => ({
  row: 1,
  description: "row",
  year: 2021,
  value: null,
  gpc: "",
  scope: "",
  ambiguous: false,
  rowType: "Value",
  notation: "",
  scored: true,
  note: "",
  ...partial,
});

export const keyFile = (
  rows: KeyRow[],
  extra: Partial<KeyFile> = {},
): KeyFile => ({
  id: "T-001",
  city: "Test",
  country: "Testland",
  year: 2021,
  fileName: "test.pdf",
  expectedTotal: null,
  toleranceText: "±1 t",
  tolerance: 1,
  totalTolerance: 1,
  keyValueRows: rows.filter((item) => item.rowType.startsWith("Value")).length,
  rows,
  distractors: [],
  ...extra,
});

export const storedValue = (
  gpc: string,
  scope: string | null,
  valueT: number,
  extra: Partial<StoredValue> = {},
): StoredValue => ({
  gpc,
  scope,
  valueT,
  omit: false,
  notation: null,
  ...extra,
});
