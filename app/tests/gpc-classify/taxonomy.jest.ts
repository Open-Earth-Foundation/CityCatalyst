import { describe, expect, it } from "@jest/globals";
import {
  loadTaxonomy,
  refInTaxonomy,
} from "../../scripts/gpc-classify/taxonomy";

describe("taxonomy", () => {
  const { refs, sha256 } = loadTaxonomy();

  it("loads the pinned references with a stable hash", () => {
    expect(refs.has("I.1.1")).toBe(true);
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(loadTaxonomy().sha256).toBe(sha256);
  });

  it.each([
    ["I.1.1", true],
    ["I.1.x", true],
    ["I.x", true],
    ["I.9.9", false],
    ["I.9.x", false],
    ["Scope 1", false],
    ["II", false],
    ["", false],
  ])("refInTaxonomy(%s) is %s", (ref, expected) => {
    expect(refInTaxonomy(ref, refs)).toBe(expected);
  });
});
