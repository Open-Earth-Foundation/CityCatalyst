import { describe, expect, it } from "@jest/globals";
import { excludeRows } from "../scripts/crva-eval/exclude-rows";
import type { ScoredRow } from "../scripts/crva-eval/types";

function row(overrides: Partial<ScoredRow>): ScoredRow {
  return {
    kind: "gold",
    rowNumber: 2,
    fieldId: "B1.2a",
    itemKey: "Sequías",
    goldStatus: "FOUND",
    goldValue: "",
    goldEvidence: "",
    goldPages: [],
    isV0Field: true,
    trap: false,
    modelValue: "",
    modelEvidence: "",
    modelStatus: "NOT_FOUND",
    verdict: "Omission",
    notes: "",
    reason: "",
    uncertain: false,
    partialReason: null,
    cause: null,
    judgeVerdict: null,
    ...overrides,
  };
}

const keep = row({ fieldId: "B1.2a", itemKey: "Tempestades" });
const example = row({ fieldId: "B1.2a", itemKey: "Sequías" });

describe("excludeRows", () => {
  it("excludes the named gold rows and keeps the rest", () => {
    const { kept, excluded } = excludeRows([example, keep], ["B1.2a/Sequías"]);
    expect(excluded).toEqual([example]);
    expect(kept).toEqual([keep]);
  });

  it("excludes a duplicate of an excluded row", () => {
    const duplicate = row({
      kind: "duplicate",
      rowNumber: null,
      fieldId: "B1.2a",
      itemKey: "Sequías",
      notes: "duplicate of Sequías",
      modelValue: "Sequías — texto",
    });
    const { kept, excluded } = excludeRows(
      [example, duplicate, keep],
      ["B1.2a/Sequías"],
    );
    expect(excluded).toHaveLength(2);
    expect(kept).toEqual([keep]);
  });

  it("excludes an extra value whose note points at an excluded row", () => {
    const extra = row({
      kind: "extra",
      rowNumber: null,
      fieldId: "A2.5a",
      itemKey: "",
      verdict: "Misattribution",
      modelValue: "Indicador — texto",
      notes: "belongs in B1.2a/Sequías",
    });
    const { kept, excluded } = excludeRows(
      [example, extra, keep],
      ["B1.2a/Sequías"],
    );
    expect(excluded).toContain(extra);
    expect(kept).toEqual([keep]);
  });

  it("excludes an extra whose note also names the adapter field", () => {
    const extra = row({
      kind: "extra",
      rowNumber: null,
      fieldId: "A2.4",
      itemKey: "",
      verdict: "Misattribution",
      notes: "belongs in B1.2a/Sequías; adapter field A2.4a",
    });
    expect(excludeRows([example, extra], ["B1.2a/Sequías"]).excluded).toContain(
      extra,
    );
  });

  it("keeps an extra value that points at another row", () => {
    const extra = row({
      kind: "extra",
      rowNumber: null,
      fieldId: "A2.5a",
      itemKey: "",
      verdict: "Misattribution",
      notes: "belongs in B1.2a/Sequías de verano",
    });
    const { kept } = excludeRows([example, extra], ["B1.2a/Sequías"]);
    expect(kept).toEqual([extra]);
  });

  it("throws Unknown gold row for a key that is not in the file", () => {
    expect(() => excludeRows([keep], ["B1.2a/Sequías"])).toThrow(
      "Unknown gold row: B1.2a/Sequías",
    );
  });

  it("matches keys exactly, with no trimming or case folding", () => {
    const spaced = row({ fieldId: "A2.5a", itemKey: "Niños/as" });
    const single = row({ fieldId: "A1.1", itemKey: "-" });
    expect(() => excludeRows([spaced], ["A2.5a/Niños/as "])).toThrow(
      "Unknown gold row: A2.5a/Niños/as ",
    );
    expect(() => excludeRows([spaced], ["a2.5a/niños/as"])).toThrow(
      "Unknown gold row",
    );
    expect(excludeRows([spaced, single], ["A1.1/-"]).excluded).toEqual([
      single,
    ]);
  });

  it("maps adapter field A2.4a rows to the gold key A2.4/<itemKey>", () => {
    const aliased = row({ fieldId: "A2.4a", itemKey: "Public Health" });
    expect(excludeRows([aliased], ["A2.4/Public Health"]).excluded).toEqual([
      aliased,
    ]);
  });
});
