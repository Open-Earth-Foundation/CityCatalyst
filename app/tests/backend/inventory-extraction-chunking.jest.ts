/**
 * Unit tests for Path C document chunking helpers (multi-chunk stress readiness).
 */
import { describe, expect, it } from "@jest/globals";
import {
  mergeAndDedupeRows,
  normalizeExtractedRows,
  PATH_C_CHUNK_OVERLAP,
  PATH_C_CHUNK_SIZE,
  PATH_C_CHUNK_THRESHOLD,
  splitIntoChunks,
  type ExtractedRow,
} from "@/backend/InventoryExtractionService";
import { cases } from "../helpers/cases";

describe("normalizeExtractedRows", () => {
  it("keeps the document source apart from the activity data source", () =>
    cases({
      "keeps document source separate from activity data source": () => {
        const rows = normalizeExtractedRows([
          {
            year: 2025,
            sector: "Stationary Energy",
            subsector: "Residential Buildings",
            category: "Natural gas",
            totalCO2e: 10,
            source: "Table 5",
            activityDataSource: null,
          },
        ]);

        expect(rows[0].source).toBe("Table 5");
        expect(rows[0].activityDataSource).toBeNull();
        expect(rows[0].activityType).toBe("Natural gas");
      },

      "keeps an explicitly extracted activity data source": () => {
        const rows = normalizeExtractedRows([
          {
            year: 2025,
            sector: "Stationary Energy",
            subsector: "Residential Buildings",
            category: "Natural gas",
            totalCO2e: 10,
            source: "Table 5",
            activityDataSource: "Utility ledger",
          },
        ]);

        expect(rows[0].activityDataSource).toBe("Utility ledger");
      },
    }));
});

describe("splitIntoChunks", () => {
  it("returns one chunk for short content and overlapping chunks above the threshold", () =>
    cases({
      "returns a single chunk when content fits in one window": () => {
        const content = "a".repeat(1000);
        expect(splitIntoChunks(content, 40_000, 4_000)).toEqual([content]);
      },

      "produces multiple overlapping chunks above Path C thresholds": () => {
        // Content just over CHUNK_THRESHOLD forces multi-chunk extraction in production.
        const content = "x".repeat(PATH_C_CHUNK_THRESHOLD + 1);
        const chunks = splitIntoChunks(
          content,
          PATH_C_CHUNK_SIZE,
          PATH_C_CHUNK_OVERLAP,
        );
        expect(chunks.length).toBeGreaterThanOrEqual(2);
        expect(chunks[0].length).toBe(PATH_C_CHUNK_SIZE);
        // Overlap: next chunk starts PATH_C_CHUNK_OVERLAP chars before end of previous.
        expect(
          chunks[1].startsWith(chunks[0].slice(-PATH_C_CHUNK_OVERLAP)),
        ).toBe(true);
      },
    }));
});

describe("mergeAndDedupeRows", () => {
  it("keeps unique rows and drops overlap duplicates", () => {
    const row = (sector: string, totalCO2e: number): ExtractedRow =>
      ({
        sector,
        totalCO2e,
        year: 2022,
      }) as ExtractedRow;
    const a = row("Energy", 10);
    const b = row("Waste", 20);
    const merged = mergeAndDedupeRows([
      [a, b],
      [b, row("Transport", 30)],
    ]);
    expect(merged).toHaveLength(3);
  });
});
