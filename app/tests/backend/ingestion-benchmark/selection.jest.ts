import { describe, expect, it } from "@jest/globals";
import { join } from "node:path";
import type { Block } from "@/backend/ingestion-benchmark/report";
import {
  MAX_FILES_PER_RUN,
  SelectionError,
  groupsOf,
  loadManifest,
  selectCases,
  type CaseManifestEntry,
} from "@/backend/ingestion-benchmark/selection";
import { cases } from "../../helpers/cases";

const entry = (
  id: string,
  over: Partial<CaseManifestEntry> = {},
): CaseManifestEntry => ({
  id,
  city: "City",
  country: "Country",
  year: 2020,
  block: "validated",
  totalOnly: false,
  textTables: null,
  fileName: `${id}.pdf`,
  ...over,
});

const manifest = [entry("C-004"), entry("C-010"), entry("C-020")];

describe("selectCases", () => {
  it("rejects bad --cases/--set combinations and unknown ids", () =>
    cases({
      "throws when --cases and --set are both given": () => {
        expect(() =>
          selectCases(manifest, { cases: "C-004", set: "validated" }),
        ).toThrow(SelectionError);
      },

      "throws when neither --cases nor --set is given": () => {
        expect(() => selectCases(manifest, {})).toThrow(SelectionError);
      },

      "throws on unknown id and lists valid ids": () => {
        try {
          selectCases(manifest, { cases: "C-004,C-999" });
          throw new Error("should have thrown");
        } catch (e) {
          expect(e).toBeInstanceOf(SelectionError);
          expect((e as SelectionError).ids).toEqual(["C-999"]);
          expect((e as Error).message).toContain("C-999");
          expect((e as Error).message).toContain("C-004, C-010, C-020");
        }
      },
    }));

  it("normalises ids and enforces the 10-file cap", () =>
    cases({
      "trims and upper-cases ids": () => {
        const out = selectCases(manifest, { cases: "c-004, C-010" });
        expect(out.map((c) => c.id)).toEqual(["C-004", "C-010"]);
      },

      "ignores repeated ids, in any case, before the 10-file cap": () => {
        const big = Array.from({ length: 10 }, (_, i) =>
          entry(`C-${String(100 + i)}`),
        );
        const ids = big.map((c) => c.id);
        const repeated = [...ids, ids[0].toLowerCase(), ` ${ids[1]} `].join(
          ",",
        );
        expect(selectCases(big, { cases: repeated }).map((c) => c.id)).toEqual(
          ids,
        );
      },

      "throws SelectionError with all ids for 11 files, passes for 10": () => {
        const big = Array.from({ length: 11 }, (_, i) =>
          entry(`C-${String(100 + i)}`),
        );
        const ids = big.map((c) => c.id);
        expect(MAX_FILES_PER_RUN).toBe(10);
        try {
          selectCases(big, { cases: ids.join(",") });
          throw new Error("should have thrown");
        } catch (e) {
          expect(e).toBeInstanceOf(SelectionError);
          expect((e as SelectionError).ids).toEqual(ids);
        }
        expect(
          selectCases(big, { cases: ids.slice(0, 10).join(",") }),
        ).toHaveLength(10);
      },
    }));

  it("selects a block with --set and filters with --eligible", () =>
    cases({
      "selects a whole block with --set": () => {
        const m = [entry("C-1"), entry("C-2", { block: "held-out" })];
        expect(selectCases(m, { set: "held-out" }).map((c) => c.id)).toEqual([
          "C-2",
        ]);
      },

      "--eligible keeps textTables true and not totalOnly": () => {
        const m = [
          entry("C-1", { textTables: true }),
          entry("C-2", { textTables: true, totalOnly: true }),
          entry("C-3", { textTables: false }),
          entry("C-4", { textTables: null }),
        ];
        expect(
          selectCases(m, { set: "validated", eligible: true }).map((c) => c.id),
        ).toEqual(["C-1"]);
      },

      "throws when --eligible leaves no case (every textTables is null)":
        () => {
          expect(() =>
            selectCases(manifest, { set: "validated", eligible: true }),
          ).toThrow(SelectionError);
        },
    }));
});

describe("cases.json", () => {
  const path = join(process.cwd(), "benchmarks/pdf/cases.json");
  const blocks: Block[] = ["validated", "held-out", "dev"];

  it("has 27 unique ids and every block value is valid", () => {
    const m = loadManifest(path);
    expect(m).toHaveLength(27);
    expect(new Set(m.map((c) => c.id)).size).toBe(27);
    // Masterton (C-026) has no answer key and is not part of the test set.
    expect(m.map((c) => c.id)).not.toContain("C-026");
    for (const c of m) expect(blocks).toContain(c.block);
    expect(m.filter((c) => c.totalOnly).map((c) => c.id)).toEqual([
      "C-006",
      "C-022",
      "C-023",
      "C-024",
      "C-025",
    ]);
  });
});

describe("selectCases --all", () => {
  const many = Array.from({ length: 27 }, (_, i) =>
    entry(`C-${String(i + 1).padStart(3, "0")}`),
  );

  it("selects every case, alone, and splits into groups of 10", () =>
    cases({
      "selects every case past the per-run limit": () => {
        expect(selectCases(many, { all: true })).toHaveLength(27);
      },

      "cannot be combined with --cases or --set": () => {
        expect(() =>
          selectCases(many, { all: true, set: "validated" }),
        ).toThrow(SelectionError);
        expect(() => selectCases(many, { all: true, cases: "C-001" })).toThrow(
          SelectionError,
        );
      },

      "splits a selection into groups of at most 10, in order": () => {
        const groups = groupsOf(many);
        expect(groups.map((g) => g.length)).toEqual([10, 10, 7]);
        expect(groups.flat()).toEqual(many);
      },
    }));
});
