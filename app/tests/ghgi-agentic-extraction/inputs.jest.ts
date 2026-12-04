import { describe, expect, it } from "@jest/globals";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import {
  HELD_OUT,
  buildUserPrompt,
  cityLabel,
  loadCases,
  pyJsonDumps,
} from "../../scripts/ghgi-agentic-extraction/inputs";
import { loadManifest } from "@/backend/ingestion-benchmark/selection";

const MANIFEST = path.resolve("benchmarks/pdf/cases.json");
const FIXTURE = path.resolve(
  "tests/ghgi-agentic-extraction/fixtures/mirco-load-prompts.json",
);
const MIRCO_DIR = process.env.MIRCO_DIR;

describe("pyJsonDumps", () => {
  it("matches Python json.dumps: separators and unicode escapes", () => {
    expect(pyJsonDumps({ city: "Münster", year: 2022, guidance: "a" })).toBe(
      String.raw`{"city": "M\u00fcnster", "year": 2022, "guidance": "a"}`,
    );
  });

  it("serialises a null year", () => {
    expect(pyJsonDumps({ year: null })).toBe('{"year": null}');
  });

  it("escapes astral code points as surrogate pairs", () => {
    expect(pyJsonDumps("😀")).toBe(String.raw`"\ud83d\ude00"`);
  });
});

describe("cases", () => {
  it("labels a case like Mirco's catalogue", () => {
    const [c] = loadCases(MANIFEST, ["C-033"]);
    expect(cityLabel(c)).toBe("C-033 · Aspen · 2023 · canonical");
  });

  it("throws for an id that is not in cases.json", () => {
    expect(() => loadCases(MANIFEST, ["C-099"])).toThrow(
      "C-099 is not in cases.json",
    );
  });

  it("HELD_OUT lists the nine held-out ids", () => {
    expect(HELD_OUT).toEqual([
      "C-027",
      "C-028",
      "C-029",
      "C-030",
      "C-031",
      "C-033",
      "C-034",
      "C-035",
      "C-036",
    ]);
    const manifest = loadManifest(MANIFEST);
    for (const id of HELD_OUT) {
      expect(manifest.find((c) => c.id === id)?.block).toBe("held-out");
    }
  });
});

const parity = MIRCO_DIR ? describe : describe.skip;
if (!MIRCO_DIR) {
  console.warn("MIRCO_DIR is not set: skipping the Mirco parity tests.");
}

parity("parity with Mirco's BenchmarkCatalog.load", () => {
  const fixture = JSON.parse(readFileSync(FIXTURE, "utf8")) as Record<
    string,
    string
  >;
  const ids = Object.keys(fixture);

  it("has 12 fixture entries", () => {
    expect(ids).toHaveLength(12);
  });

  it.each(ids)("%s user prompt is byte-identical", (id) => {
    const promptPath = path.join(
      MIRCO_DIR!,
      "benchmarks",
      "prompts",
      "ghgi.md",
    );
    expect(existsSync(promptPath)).toBe(true);
    const ghgiMd = readFileSync(promptPath, "utf8");
    const [c] = loadCases(MANIFEST, [id]);
    expect(buildUserPrompt(ghgiMd, c)).toBe(fixture[id]);
  });
});
