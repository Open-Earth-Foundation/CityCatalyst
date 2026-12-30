import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import path from "node:path";
import Decimal from "decimal.js";
import {
  createReplayMethod,
  savedResponseName,
  type SavedResponse,
} from "@/backend/pdf-extraction/methods/replay";
import {
  estimateCost,
  PRICE_TABLE_VERSION,
} from "@/backend/pdf-extraction/pricing";
import { verifyObservations } from "@/backend/pdf-extraction/verify-evidence";
import { defaultTextMatch } from "@/backend/pdf-extraction/text-match";
import {
  ghgiAdapter,
  pageTextFromOcrResult,
} from "@/backend/pdf-extraction/host/citycatalyst";
import type { MistralOcrResult } from "@/backend/MistralOcrService";
import type { ExtractionMethodInput } from "@/backend/pdf-extraction/contracts";

const CONTENT_HASH =
  "1951bd47f20ac9e05619b0f27a487ce41710c456c3a95172b3b2178855235366";
const FIXTURES = path.join(process.cwd(), "tests/pdf-extraction/fixtures");
const RESPONSE_FILE = path.join(
  process.cwd(),
  "src/backend/pdf-extraction/methods/replay/responses",
  savedResponseName(CONTENT_HASH, "ghgi.report_rows", "1.0.0"),
);

const input: ExtractionMethodInput = {
  source: { documentId: "00000000-0000-4000-8000-000000000001", version: 1 },
  contentHash: CONTENT_HASH,
  adapter: { id: "ghgi.report_rows", version: "1.0.0" },
  scope: { mode: "full_document" },
  context: {},
  sourceArtifacts: [
    {
      id: "p1-ocr",
      type: "ocr",
      page: 1,
      producer: "mistral_ocr@test",
      contentHash: "0".repeat(64),
    },
  ],
};

const saved: SavedResponse = {
  capturedAt: "2026-12-09T00:00:00.000Z",
  synthetic: false,
  model: "test-model",
  usage: { promptTokens: 1200, completionTokens: 300 },
  envelope: {
    data: {
      observations: [],
      evidence: [],
      pagesReviewed: [{ fieldId: "ghgi.emissions_cell", pages: [1] }],
    },
  },
};

describe("replay method", () => {
  it("has id replay and version 1", () => {
    const method = createReplayMethod(async () => null);
    expect([method.id, method.version]).toEqual(["replay", "1"]);
  });

  it("returns the saved envelope data as candidates, and every source artifact of the run", async () => {
    const method = createReplayMethod(async () => JSON.stringify(saved));
    const step = await method.start(input, "key-1");
    expect(step).toEqual({
      state: "complete",
      rawOutput: saved.envelope,
      candidates: saved.envelope.data,
      // The saved response does not say what the model read.
      sourceArtifacts: input.sourceArtifacts,
      usage: { model: saved.model, promptTokens: 1200, completionTokens: 300 },
    });
  });

  it("asks the loader for the file named after hash and adapter", async () => {
    const names: string[] = [];
    await createReplayMethod(async (n) => {
      names.push(n);
      return null;
    }).start(input, "key-1");
    expect(names).toEqual([`${CONTENT_HASH}.ghgi.report_rows@1.0.0.json`]);
  });

  it("fails with no_saved_response when nothing is saved for the document", async () => {
    const step = await createReplayMethod(async () => null).start(
      input,
      "key-1",
    );
    expect(step).toEqual({
      state: "failed",
      issue: { code: "no_saved_response", message: expect.any(String) },
    });
  });

  it("fails with invalid_model_output and keeps the raw text when the saved file is not JSON", async () => {
    const step = await createReplayMethod(
      async () => '{"envelope": {"data": ',
    ).start(input, "key-1");
    expect(step).toMatchObject({
      state: "failed",
      issue: { code: "invalid_model_output" },
      rawOutput: '{"envelope": {"data": ',
    });
  });

  it("fails with invalid_model_output when the JSON has no envelope", async () => {
    const step = await createReplayMethod(async () => "{}").start(
      input,
      "key-1",
    );
    expect(step).toMatchObject({
      state: "failed",
      issue: { code: "invalid_model_output" },
    });
  });

  it("resume behaves like start", async () => {
    const method = createReplayMethod(async () => JSON.stringify(saved));
    expect(await method.resume(input, {})).toEqual(
      await method.start(input, "key-1"),
    );
  });

  it.each([
    [{ adapter: { id: "../../secrets", version: "1.0.0" } }],
    [{ adapter: { id: "ghgi.report_rows", version: "1.0.0/../../x" } }],
    [{ adapter: { id: "ghgi\\..\\x", version: "1.0.0" } }],
    [{ contentHash: "../" + "0".repeat(61) }],
    [{ contentHash: "A".repeat(64) }],
  ])(
    "refuses an unsafe saved-response key without reading: %j",
    async (override) => {
      const names: string[] = [];
      const step = await createReplayMethod(async (n) => {
        names.push(n);
        return JSON.stringify(saved);
      }).start({ ...input, ...override }, "key-1");
      expect(step).toEqual({
        state: "failed",
        issue: { code: "no_saved_response", message: expect.any(String) },
      });
      expect(names).toEqual([]);
    },
  );

  it("builds the file name from hash and adapter", () =>
    expect(savedResponseName("abc", "ghgi.report_rows", "1.0.0")).toBe(
      "abc.ghgi.report_rows@1.0.0.json",
    ));

  it("the default loader reads the committed saved response and returns null for other documents", async () => {
    const found = await createReplayMethod().start(input, "key-1");
    expect(found.state).toBe("complete");
    const missing = await createReplayMethod().start(
      { ...input, contentHash: "0".repeat(64) },
      "key-1",
    );
    expect(missing).toMatchObject({
      state: "failed",
      issue: { code: "no_saved_response" },
    });
  });
});

describe("estimateCost", () => {
  it("returns a null cost for a null or unknown model", () => {
    expect(
      estimateCost({ model: null, promptTokens: 10, completionTokens: 5 }),
    ).toEqual({
      model: null,
      promptTokens: 10,
      completionTokens: 5,
      estimatedCostUsd: null,
      priceTableVersion: PRICE_TABLE_VERSION,
    });
    expect(
      estimateCost({ model: "nope", promptTokens: 10, completionTokens: 5 }),
    ).toMatchObject({ estimatedCostUsd: null });
  });

  it("returns a null cost for a model named like an Object prototype key", () => {
    for (const model of ["constructor", "toString", "__proto__"]) {
      expect(
        estimateCost({ model, promptTokens: 10, completionTokens: 5 })
          .estimatedCostUsd,
      ).toBeNull();
    }
  });

  it("prices a known model to 6 decimal places", () => {
    const table = { m: { inputPerMTok: "3.00", outputPerMTok: "15.00" } };
    expect(
      estimateCost(
        { model: "m", promptTokens: 1200, completionTokens: 300 },
        table,
      ).estimatedCostUsd,
    ).toBe("0.008100");
    expect(new Decimal("0.0081").toFixed(6)).toBe("0.008100");
  });
});

function readJson(file: string) {
  return JSON.parse(readFileSync(file, "utf8"));
}

describe("saved fixtures", () => {
  const ocr = readJson(
    path.join(FIXTURES, "sample-ocr.json"),
  ) as MistralOcrResult;
  const pageText = pageTextFromOcrResult(ocr);
  const pages = pageText.pages;
  const variants = {
    base: readJson(RESPONSE_FILE) as SavedResponse,
    unresolved: readJson(
      path.join(FIXTURES, "sample-response.unresolved-scope.synthetic.json"),
    ) as SavedResponse,
  };

  it.each(["base", "unresolved"] as const)(
    "%s: candidates validate and every value verifies",
    (name) => {
      const output = ghgiAdapter.outputSchema.parse(
        variants[name].envelope.data,
      );
      expect(output.observations.map((o) => o.printed.value)).toEqual([
        "1200.5",
        "850.2",
        "3400.0",
        "410.8",
      ]);
      const results = verifyObservations(
        output,
        pages,
        defaultTextMatch,
        ghgiAdapter,
        pageText.sourceArtifacts,
        pageText.documentPages,
      );
      expect(results.map((r) => r.fields.value?.status)).toEqual(
        results.map(() => "verified"),
      );
      if (name === "base") {
        // Each row prints its unit, scope and row label in the quote they cite.
        const inQuote = { status: "verified", method: "in_quote" };
        for (const r of results)
          expect(r.fields).toMatchObject({
            unit: inQuote,
            scope: inQuote,
            rowLabel: inQuote,
          });
      } else {
        // The model cannot tell which scope Commercial's "Scope1" names: the
        // verifier leaves it inconclusive and the GHGI scope check flags it
        // (pipeline.jest.ts).
        expect(results[1].fields.scope).toEqual({
          status: "inconclusive",
          issue: "interpretation_flagged",
        });
      }
      expect(variants[name].synthetic).toBe(true);
    },
  );
});
