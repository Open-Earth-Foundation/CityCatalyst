import { describe, expect, it } from "@jest/globals";
import {
  buildCheckedResult,
  convertObservations,
  parseCandidates,
} from "@/backend/pdf-extraction/pipeline";
import { toResultView } from "@/backend/pdf-extraction/result-view";
import { verifyObservations } from "@/backend/pdf-extraction/verify-evidence";
import { defaultTextMatch } from "@/backend/pdf-extraction/text-match";
import {
  checkAdapterRegistration,
  loadAdapterPrompt,
} from "@/backend/pdf-extraction/registry";
import { registry } from "@/backend/pdf-extraction/host/citycatalyst";
import type { CandidateOutput } from "@/backend/pdf-extraction/contracts";
import type { PageTextResult } from "@/backend/pdf-extraction/page-text";
import {
  assembleGroups,
  crvaLikeAdapter,
  displayKey,
} from "./fixtures/crva-like-adapter";
import { TEXT_ONLY } from "./fixtures/interpretations";
import { withOcrArtifacts } from "./fixtures/page-text";

type Observation = CandidateOutput["observations"][number];
type Evidence = CandidateOutput["evidence"][number];

// The Riverton sentences of the CRVA mock (crva/app/mock/fixtures/riverton).
const BOUNDARY =
  "This plan covers the City of Riverton within its official administrative boundary.";
const MERI =
  "The River Meri moderates summer heat, but autumn storms push water into low-lying districts.";
const LOWMOOR =
  "Many informal settlements sit on the banks of the Lowmoor channel, which floods often.";

const PAGE_TEXT: PageTextResult = withOcrArtifacts({
  pages: new Map([
    [8, { page: 8, text: BOUNDARY, tables: [] }],
    [14, { page: 14, text: MERI, tables: [] }],
    [15, { page: 15, text: LOWMOOR, tables: [] }],
  ]),
  documentPages: 15,
  producer: "test",
});

const evidence = (id: string, page: number, quote: string): Evidence => ({
  id,
  page,
  printedPageLabel: String(page),
  kind: "text",
  quote,
  locator: null,
});

const observation = (
  fieldId: string,
  value: string,
  evidenceId: string,
  group: number | null,
): Observation => ({
  fieldId,
  valueKind: "value",
  printed: { value, category: null },
  claimEvidence: { value: evidenceId, category: null },
  componentOf: null,
  group,
  interpretation: TEXT_ONLY,
});

const MERI_DESCRIPTION =
  "moderates summer heat, but autumn storms push water into low-lying districts";
const LOWMOOR_DESCRIPTION =
  "Many informal settlements sit on the banks of the Lowmoor channel, which floods often";

const meriName = (group: number | null = 0, ev = "ev_meri") =>
  observation("A2.1b.name", "River Meri", ev, group);
const meriDescription = (group: number | null = 0, ev = "ev_meri") =>
  observation("A2.1b.description", MERI_DESCRIPTION, ev, group);
const lowmoorName = (group: number | null = 1, ev = "ev_lowmoor") =>
  observation("A2.1b.name", "Lowmoor channel", ev, group);
const lowmoorDescription = (group: number | null = 1, ev = "ev_lowmoor") =>
  observation("A2.1b.description", LOWMOOR_DESCRIPTION, ev, group);
const boundary = (group: number | null = null) =>
  observation(
    "A1.1",
    "the City of Riverton within its official administrative boundary",
    "ev_boundary",
    group,
  );

/**
 * The given observations with the mock's evidence: one sentence per water
 * body, which the name and the description of that body both cite.
 */
function candidates(
  observations: Observation[],
  extraEvidence: Evidence[] = [],
): CandidateOutput {
  return {
    observations,
    evidence: [
      evidence("ev_boundary", 8, BOUNDARY),
      evidence("ev_meri", 14, MERI),
      evidence("ev_lowmoor", 15, LOWMOOR),
      ...extraEvidence,
    ],
    pagesReviewed: [
      { fieldId: "A1.1", pages: [8] },
      { fieldId: "A2.1b.name", pages: [14, 15] },
      { fieldId: "A2.1b.description", pages: [14, 15] },
    ],
  };
}

/**
 * Two water bodies of A2.1b, interleaved: neither the order of the
 * observations nor of the parts pairs them, the group index does.
 */
const twoRivers = () =>
  candidates([
    lowmoorDescription(),
    meriName(),
    boundary(),
    lowmoorName(),
    meriDescription(),
  ]);

function run(candidates: unknown, pageText: PageTextResult = PAGE_TEXT) {
  const adapter = crvaLikeAdapter;
  const parsed = parseCandidates(adapter, candidates);
  const verification = verifyObservations(
    parsed.output,
    pageText.pages,
    defaultTextMatch,
    adapter,
    pageText.sourceArtifacts,
    pageText.documentPages,
  );
  const conversion = convertObservations(parsed, verification, adapter);
  return toResultView(
    buildCheckedResult({
      runId: "run-1",
      source: { documentId: "doc-1", version: 1 },
      adapter,
      parsed,
      verification,
      conversion,
      pageText,
      sourceArtifacts: pageText.sourceArtifacts,
      lineage: {
        rawOutputRef: "extraction:run-1:1",
        verificationRef: "verification:run-1:1",
        conversionRef: "conversion:run-1:1",
      },
    }),
  );
}

const INCONCLUSIVE = {
  status: "inconclusive",
  issue: "visual_review_required",
};
/** What the document check is when the model read OCR text. */
const NOT_CHECKED = { status: "not_checked" };
const statuses = (result: ReturnType<typeof run>) =>
  result.observations.map((o) => [
    displayKey(o.fieldId, o.group),
    o.verification.status,
  ]);

describe("the CRVA-like test adapter", () => {
  it("is not registered in the production registry", () => {
    expect(() => registry.getAdapter("test.crva_like", "1.0.0")).toThrow(
      "not registered",
    );
  });

  it("registers soundly and loads its prompt after the provenance prompt", () => {
    expect(checkAdapterRegistration(crvaLikeAdapter)).toEqual([]);
    const { text, resourceHashes } = loadAdapterPrompt(crvaLikeAdapter);
    expect(text.indexOf("Every claim you return")).toBe(0);
    expect(text).toContain("`A2.1b.name` and `A2.1b.description`");
    expect(Object.keys(resourceHashes)).toEqual([
      "core:prompts/provenance.md",
      "prompt.md",
    ]);
  });

  it("verifies each part of two water bodies on its own and keeps its group index", () => {
    const result = run(twoRivers());
    expect(statuses(result)).toEqual([
      ["A2.1b[1].description", "verified"],
      ["A2.1b[0].name", "verified"],
      ["A1.1", "verified"],
      ["A2.1b[1].name", "verified"],
      ["A2.1b[0].description", "verified"],
    ]);
    expect(result.issues).toEqual([]);
    expect(result.summary).toMatchObject({ observations: 5, verified: 5 });
  });

  it("rebuilds each water body with its own name and description", () => {
    expect(assembleGroups(run(twoRivers()))).toEqual([
      {
        index: 0,
        name: "River Meri",
        description: MERI_DESCRIPTION,
        statuses: { name: "verified", description: "verified" },
      },
      {
        index: 1,
        name: "Lowmoor channel",
        description: LOWMOOR_DESCRIPTION,
        statuses: { name: "verified", description: "verified" },
      },
    ]);
  });

  it("fails the description whose quote is not on its page and keeps the name of that item verified", () => {
    // The Lowmoor description cites the River Meri sentence on page 15,
    // where that sentence is not printed.
    const result = run(
      candidates(
        [
          lowmoorDescription(1, "ev_wrong"),
          meriName(),
          boundary(),
          lowmoorName(),
          meriDescription(),
        ],
        [evidence("ev_wrong", 15, MERI)],
      ),
    );
    expect(
      result.observations[0].verification.fields.value?.sourceArtifact,
    ).toEqual({
      status: "failed",
      issue: "quote_not_on_page",
    });
    expect(result.issues).toEqual([
      {
        id: "i1",
        code: "quote_not_on_page",
        // The citation was not found: another reading looks for it.
        kind: "processing",
        observationId: "obs_1",
        field: "value",
      },
    ]);
    expect(assembleGroups(result)).toEqual([
      expect.objectContaining({
        index: 0,
        statuses: { name: "verified", description: "verified" },
      }),
      expect.objectContaining({
        index: 1,
        statuses: { name: "verified", description: "failed" },
      }),
    ]);
    expect(result.summary).toMatchObject({ observations: 5, failed: 1 });
  });

  it("leaves only the description that cites the other body's sentence inconclusive", () => {
    // The River Meri sentence is printed on page 14 but does not hold the
    // Lowmoor description.
    const result = run(
      candidates([
        lowmoorDescription(1, "ev_meri"),
        meriName(),
        boundary(),
        lowmoorName(),
        meriDescription(),
      ]),
    );
    expect(
      result.observations[0].verification.fields.value?.sourceArtifact,
    ).toEqual(INCONCLUSIVE);
    expect(assembleGroups(result).map((item) => item.statuses)).toEqual([
      { name: "verified", description: "verified" },
      { name: "verified", description: "inconclusive" },
    ]);
    expect(result.observations[2].verification.status).toBe("verified");
  });

  // Accepted (spec of CC-1413, part 3): which parts belong together is the
  // model's reading, and code does not check it.
  it("verifies a name and a description of two water bodies under one index", () => {
    const result = run(
      candidates([
        meriName(0),
        lowmoorDescription(0),
        lowmoorName(1),
        meriDescription(1),
      ]),
    );
    expect(result.issues).toEqual([]);
    expect(assembleGroups(result)).toEqual([
      {
        index: 0,
        name: "River Meri",
        description: LOWMOOR_DESCRIPTION,
        statuses: { name: "verified", description: "verified" },
      },
      {
        index: 1,
        name: "Lowmoor channel",
        description: MERI_DESCRIPTION,
        statuses: { name: "verified", description: "verified" },
      },
    ]);
  });

  it("leaves a part given twice for one item inconclusive", () => {
    const result = run(
      candidates([
        meriName(0),
        observation("A2.1b.name", "Meri", "ev_meri", 0),
        meriDescription(0),
      ]),
    );
    expect(statuses(result)).toEqual([
      ["A2.1b[0].name", "inconclusive"],
      ["A2.1b[0].name", "inconclusive"],
      ["A2.1b[0].description", "verified"],
    ]);
    const duplicate = (observationId: string) => ({
      id: expect.any(String),
      code: "visual_review_required",
      kind: "processing",
      observationId,
      field: "value",
      detail: { check: "duplicate_part", fieldId: "A2.1b.name", group: 0 },
    });
    expect(result.issues).toEqual([duplicate("obs_1"), duplicate("obs_2")]);
    expect(assembleGroups(result)).toEqual([
      {
        index: 0,
        name: "River Meri",
        description: MERI_DESCRIPTION,
        statuses: { name: "inconclusive", description: "verified" },
      },
    ]);
  });

  it("never rebuilds a verified item from two names given for it", () => {
    const result = run(
      candidates([meriName(0), lowmoorName(0), meriDescription(0)]),
    );
    expect(result.observations.map((o) => o.verification.status)).toEqual([
      "inconclusive",
      "inconclusive",
      "verified",
    ]);
    const [item] = assembleGroups(result);
    expect(item.name).toBe("River Meri");
    expect(item.statuses.name).toBe("inconclusive");
  });

  it("keeps the first of two parts and does not leave it verified, whatever the statuses say", () => {
    const result = run(
      candidates([meriName(0), lowmoorName(0), meriDescription(0)]),
    );
    for (const o of result.observations) o.verification.status = "verified";
    expect(assembleGroups(result)).toEqual([
      {
        index: 0,
        name: "River Meri",
        description: MERI_DESCRIPTION,
        statuses: { name: "inconclusive", description: "verified" },
      },
    ]);
  });

  it("leaves a grouped part without a group index inconclusive and leaves it out of the rebuilt items", () => {
    const result = run(
      candidates([
        lowmoorDescription(),
        meriName(),
        boundary(),
        lowmoorName(null),
        meriDescription(),
      ]),
    );
    const lowmoorNameResult = result.observations[3];
    expect(lowmoorNameResult.group).toBeNull();
    expect(lowmoorNameResult.verification.fields.value?.sourceArtifact).toEqual(
      INCONCLUSIVE,
    );
    expect(lowmoorNameResult.verification.status).toBe("inconclusive");
    expect(result.issues).toEqual([
      {
        id: "i1",
        code: "visual_review_required",
        kind: "processing",
        observationId: "obs_4",
        field: "value",
        detail: { check: "group_index", fieldGroup: "A2.1b", group: null },
      },
    ]);
    expect(assembleGroups(result)[1]).toEqual({
      index: 1,
      name: null,
      description: LOWMOOR_DESCRIPTION,
      statuses: { name: null, description: "verified" },
    });
  });

  it.each([
    ["an ungrouped field with a group index", 2, 0],
    ["a grouped part with a negative group index", 1, -1],
  ])("leaves %s inconclusive", (_, index, group) => {
    const input = twoRivers();
    input.observations[index] = { ...input.observations[index], group };
    const result = run(input);
    const o = result.observations[index];
    expect(o.verification.fields.value?.sourceArtifact).toEqual(INCONCLUSIVE);
    expect(o.verification.status).toBe("inconclusive");
    expect(result.issues.map((i) => [i.code, i.observationId])).toEqual([
      ["visual_review_required", `obs_${index + 1}`],
    ]);
  });

  it("never improves a failed part when its group index is missing too", () => {
    const o = run(
      candidates(
        [lowmoorDescription(null, "ev_wrong"), lowmoorName()],
        [evidence("ev_wrong", 15, MERI)],
      ),
    ).observations[0];
    expect(o.verification.fields.value?.sourceArtifact).toEqual({
      status: "failed",
      issue: "quote_not_on_page",
    });
    expect(o.verification.status).toBe("failed");
  });

  it("verifies a name and a description in two cells of one table row and rebuilds the item", () => {
    const table = {
      id: "t1",
      headers: ["No.", "Water body", "Role"],
      rows: [["1", "River Meri (west)", "Floods often in autumn"]],
    };
    const cell = (id: string, quote: string, columnHeader: string) => ({
      ...evidence(id, 21, quote),
      kind: "table" as const,
      locator: { rowLabel: "1", columnHeader },
    });
    const result = run(
      candidates(
        [
          observation("A2.1b.name", "River Meri", "ev_name", 0),
          observation("A2.1b.description", "Floods often", "ev_role", 0),
        ],
        [
          cell("ev_name", "River Meri (west)", "Water body"),
          cell("ev_role", "Floods often in autumn", "Role"),
        ],
      ),
      withOcrArtifacts({
        pages: new Map([[21, { page: 21, text: "...", tables: [table] }]]),
        documentPages: 21,
        producer: "test",
      }),
    );
    for (const o of result.observations)
      expect(o.verification.fields.value?.sourceArtifact).toEqual({
        status: "verified",
        method: "exact_cell",
      });
    expect(result.issues).toEqual([]);
    expect(assembleGroups(result)).toEqual([
      {
        index: 0,
        name: "River Meri",
        description: "Floods often",
        statuses: { name: "verified", description: "verified" },
      },
    ]);
  });

  it("verifies a factor and its category, the label of its row", () => {
    const table = {
      id: "t1",
      headers: ["Category", "Enabling factor"],
      rows: [["Socio-economic", "Community networks"]],
    };
    const result = run(
      {
        observations: [
          {
            ...observation(
              "D1.1a.factor",
              "Community networks",
              "ev_factor",
              null,
            ),
            printed: {
              value: "Community networks",
              category: "Socio-economic",
            },
            claimEvidence: { value: "ev_factor", category: "ev_factor" },
            interpretation: {
              ...TEXT_ONLY,
              readings: { category: "socio_economic" },
            },
          },
        ],
        evidence: [
          {
            ...evidence("ev_factor", 20, "Community networks"),
            kind: "table",
            locator: {
              rowLabel: "Socio-economic",
              columnHeader: "Enabling factor",
            },
          },
        ],
        pagesReviewed: [{ fieldId: "D1.1a.factor", pages: [20] }],
      },
      withOcrArtifacts({
        pages: new Map([[20, { page: 20, text: "...", tables: [table] }]]),
        documentPages: 20,
        producer: "test",
      }),
    );
    const [o] = result.observations;
    expect(o.verification.fields).toEqual({
      value: {
        sourceArtifact: { status: "verified", method: "exact_cell" },
        originalDocument: NOT_CHECKED,
      },
      category: {
        sourceArtifact: { status: "verified", method: "row_label" },
        originalDocument: NOT_CHECKED,
      },
    });
    expect(o.parsed).toBeNull();
    expect(result.issues).toEqual([]);
  });

  it("verifies a data source and its year, both text, from one sentence", () => {
    const source = "Flood maps come from the Riverton Climate Atlas (2019).";
    const result = run(
      candidates(
        [
          observation("A1.2a.name", "Riverton Climate Atlas", "ev_source", 0),
          observation("A1.2a.year", "2019", "ev_source", 0),
        ],
        [evidence("ev_source", 9, source)],
      ),
      withOcrArtifacts({
        pages: new Map([[9, { page: 9, text: source, tables: [] }]]),
        documentPages: 9,
        producer: "test",
      }),
    );
    const inQuote = {
      value: {
        sourceArtifact: { status: "verified", method: "in_quote" },
        originalDocument: NOT_CHECKED,
      },
    };
    expect(result.observations.map((o) => o.verification.fields)).toEqual([
      inQuote,
      inQuote,
    ]);
    expect(result.issues).toEqual([]);
  });
});
