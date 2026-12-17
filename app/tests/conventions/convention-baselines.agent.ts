import { expect, it } from "@jest/globals";
import { createRequire } from "node:module";

const { checkInlineBaselines } = createRequire(import.meta.url)(
  "../../scripts/check-lint-suppressions.cjs",
) as {
  checkInlineBaselines: (
    file: string,
    previousSource: string | null,
    candidateSource: string,
    initialAdoption?: boolean,
  ) => string[];
};

const FILE = "app/tests/conventions/example.agent.ts";
const BASE = 'const EXAMPLE_BASELINE = ["old", "remaining"];';

it("rejects baseline growth and replacement while allowing entries to be removed", () => {
  const shrink = 'const EXAMPLE_BASELINE = ["remaining"] as const;';
  expect(checkInlineBaselines(FILE, BASE, shrink)).toEqual([]);
  for (const candidate of [
    'const EXAMPLE_BASELINE = ["new", "old", "remaining"];',
    'const EXAMPLE_BASELINE = ["new", "remaining"];',
  ]) {
    expect(checkInlineBaselines(FILE, BASE, candidate)).toEqual([
      `${FILE}: EXAMPLE_BASELINE added "new". Fix the new violation.`,
    ]);
  }
});

it("rejects a baseline in a new convention file after adoption", () => {
  expect(checkInlineBaselines(FILE, null, BASE)).toEqual([
    `${FILE}: EXAMPLE_BASELINE is a new baseline. Fix the new violations.`,
  ]);
  expect(checkInlineBaselines(FILE, null, "const OTHER = [];")).toEqual([]);
});

it("allows first adoption and ignores unrelated allowlists", () => {
  const expanded = `${BASE}\nconst OTHER_BASELINE = [];`;
  expect(checkInlineBaselines(FILE, null, expanded, true)).toEqual([]);
  expect(checkInlineBaselines(FILE, BASE, expanded)).toEqual([
    `${FILE}: OTHER_BASELINE is a new baseline. Fix the new violations.`,
  ]);
  expect(
    checkInlineBaselines(
      FILE,
      BASE,
      `${BASE}\nconst ALLOWLIST = getEntries();`,
    ),
  ).toEqual([]);
});

it("rejects baseline expressions without evaluating them", () => {
  expect(() =>
    checkInlineBaselines(FILE, BASE, "const EXAMPLE_BASELINE = getEntries();"),
  ).toThrow(`${FILE}: EXAMPLE_BASELINE must be a literal array of strings.`);
});
