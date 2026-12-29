import { describe, expect, it } from "@jest/globals";
import {
  buildCheckedResult,
  convertObservations,
  parseCandidates,
} from "@/backend/pdf-extraction/pipeline";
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

type Observation = CandidateOutput["observations"][number];
type Evidence = CandidateOutput["evidence"][number];

// The Riverton sentences of the CRVA mock (crva/app/mock/fixtures/riverton).
const BOUNDARY =
  "This plan covers the City of Riverton within its official administrative boundary.";
const MERI =
  "The River Meri moderates summer heat, but autumn storms push water into low-lying districts.";
const LOWMOOR =
  "Many informal settlements sit on the banks of the Lowmoor channel, which floods often.";

const PAGE_TEXT: PageTextResult = {
  pages: new Map([
    [8, { page: 8, text: BOUNDARY, tables: [] }],
    [14, { page: 14, text: MERI, tables: [] }],
    [15, { page: 15, text: LOWMOOR, tables: [] }],
  ]),
  documentPages: 15,
  producer: "test",
};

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
  );
  const conversion = convertObservations(parsed, verification, adapter);
  return buildCheckedResult({
    runId: "run-1",
    source: { documentId: "doc-1", version: 1 },
    adapter,
    parsed,
    verification,
    conversion,
    pageText,
    lineage: {
      rawOutputRef: "extraction:run-1:1",
      verificationRef: "verification:run-1:1",
      conversionRef: "conversion:run-1:1",
    },
  });
}

const INCONCLUSIVE = {
  status: "inconclusive",
  issue: "visual_review_required",
};
const statuses = (result: ReturnType<typeof run>) =>
  result.observations.map((o) => [
    displayKey(o.fieldId, o.group),
    o.verification.status,
  ]);
// A pairing the evidence does not prove is for a second reading to settle.
const unprovenPairing = (observationId: string, group: number) => ({
  id: expect.any(String),
  code: "visual_review_required",
  kind: "processing",
  observationId,
  field: "value",
  detail: { check: "unproven_pairing", fieldGroup: "A2.1b", group },
});
const sharedEvidence = (observationId: string, evidenceId: string) => ({
  id: expect.any(String),
  code: "visual_review_required",
  kind: "processing",
  observationId,
  field: "value",
  detail: { check: "shared_evidence", fieldGroup: "A2.1b", evidenceId },
});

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
    expect(result.qualityStatus).toBe("verified");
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

  it("fails the description whose quote is not on its page and leaves nothing of that item verified", () => {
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
    expect(result.observations[0].verification.fields.value).toEqual({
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
      // Every issue of the failed description is for a second reading too.
      { ...unprovenPairing("obs_1", 1), id: "i2" },
      { ...unprovenPairing("obs_4", 1), id: "i3" },
    ]);
    expect(assembleGroups(result)).toEqual([
      expect.objectContaining({
        index: 0,
        statuses: { name: "verified", description: "verified" },
      }),
      expect.objectContaining({
        index: 1,
        statuses: { name: "inconclusive", description: "failed" },
      }),
    ]);
    expect(result.qualityStatus).toBe("failed");
  });

  it("leaves a description that cites the other body's sentence inconclusive, with both items", () => {
    // The River Meri sentence is printed on page 14 but does not hold the
    // Lowmoor description. Both items now cite it, so it no longer shows
    // which name goes with which description.
    const result = run(
      candidates([
        lowmoorDescription(1, "ev_meri"),
        meriName(),
        boundary(),
        lowmoorName(),
        meriDescription(),
      ]),
    );
    expect(result.observations[0].verification.fields.value).toEqual(
      INCONCLUSIVE,
    );
    expect(assembleGroups(result).map((item) => item.statuses)).toEqual([
      { name: "inconclusive", description: "inconclusive" },
      { name: "inconclusive", description: "inconclusive" },
    ]);
    expect(result.observations[2].verification.status).toBe("verified");
  });

  it("leaves all four parts inconclusive when the group indexes pair a name with the other body's description", () => {
    const result = run(
      candidates([
        meriName(0),
        lowmoorDescription(0),
        boundary(),
        lowmoorName(1),
        meriDescription(1),
      ]),
    );
    expect(statuses(result)).toEqual([
      ["A2.1b[0].name", "inconclusive"],
      ["A2.1b[0].description", "inconclusive"],
      ["A1.1", "verified"],
      ["A2.1b[1].name", "inconclusive"],
      ["A2.1b[1].description", "inconclusive"],
    ]);
    for (const i of [0, 1, 3, 4])
      expect(result.observations[i].verification.fields.value).toEqual(
        INCONCLUSIVE,
      );
    expect(result.issues).toEqual([
      unprovenPairing("obs_1", 0),
      unprovenPairing("obs_2", 0),
      unprovenPairing("obs_4", 1),
      unprovenPairing("obs_5", 1),
      sharedEvidence("obs_1", "ev_meri"),
      sharedEvidence("obs_5", "ev_meri"),
      sharedEvidence("obs_2", "ev_lowmoor"),
      sharedEvidence("obs_4", "ev_lowmoor"),
    ]);
    expect(result.qualityStatus).toBe("inconclusive");
  });

  it("leaves all four parts inconclusive when one broad sentence holds both items and their indexes swap the descriptions", () => {
    // Each item's parts cite the same evidence item, as the pairing rule
    // asks, but that sentence holds both bodies: it cannot show which name
    // goes with which description.
    const broad =
      "The River Meri moderates summer heat, while the Lowmoor channel floods often.";
    const result = run(
      candidates(
        [
          observation("A2.1b.name", "River Meri", "ev_broad", 0),
          observation("A2.1b.description", "floods often", "ev_broad", 0),
          observation("A2.1b.name", "Lowmoor channel", "ev_broad", 1),
          observation(
            "A2.1b.description",
            "moderates summer heat",
            "ev_broad",
            1,
          ),
        ],
        [evidence("ev_broad", 16, broad)],
      ),
      {
        pages: new Map([[16, { page: 16, text: broad, tables: [] }]]),
        documentPages: 16,
        producer: "test",
      },
    );
    for (const o of result.observations)
      expect(o.verification.fields.value).toEqual(INCONCLUSIVE);
    expect(result.issues).toEqual(
      ["obs_1", "obs_2", "obs_3", "obs_4"].map((id) =>
        sharedEvidence(id, "ev_broad"),
      ),
    );
    expect(result.qualityStatus).toBe("inconclusive");
  });

  it("detects two group indexes backed by aliases for the same passage", () => {
    const result = run(
      candidates(
        [
          meriName(0),
          meriDescription(0),
          meriName(1, "copy"),
          meriDescription(1, "copy"),
        ],
        [evidence("copy", 14, MERI)],
      ),
    );
    expect(result.issues).toEqual([
      sharedEvidence("obs_1", "ev_meri"),
      sharedEvidence("obs_2", "ev_meri"),
      sharedEvidence("obs_3", "copy"),
      sharedEvidence("obs_4", "copy"),
    ]);
    expect(result.qualityStatus).toBe("inconclusive");
  });

  it("leaves one item's name and description inconclusive when they sit under two indexes citing one sentence", () => {
    const result = run(
      candidates([
        meriName(0),
        observation(
          "A2.1b.description",
          "autumn storms push water into low-lying districts",
          "ev_meri",
          1,
        ),
      ]),
    );
    expect(statuses(result)).toEqual([
      ["A2.1b[0].name", "inconclusive"],
      ["A2.1b[1].description", "inconclusive"],
    ]);
    expect(result.issues).toEqual([
      sharedEvidence("obs_1", "ev_meri"),
      sharedEvidence("obs_2", "ev_meri"),
    ]);
  });

  it("does not prove a pairing when the parts of one item cite different evidence items", () => {
    const result = run(
      candidates(
        [
          meriName(0),
          meriDescription(0, "ev_meri_again"),
          lowmoorName(),
          lowmoorDescription(),
        ],
        [evidence("ev_meri_again", 14, MERI)],
      ),
    );
    expect(statuses(result)).toEqual([
      ["A2.1b[0].name", "inconclusive"],
      ["A2.1b[0].description", "inconclusive"],
      ["A2.1b[1].name", "verified"],
      ["A2.1b[1].description", "verified"],
    ]);
  });

  it("leaves a part given twice for one item inconclusive", () => {
    // Both names come from the River Meri sentence, so only the duplicate
    // is wrong, not the pairing.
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
      "inconclusive",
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
    expect(lowmoorNameResult.verification.fields.value).toEqual(INCONCLUSIVE);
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
    expect(o.verification.fields.value).toEqual(INCONCLUSIVE);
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
    expect(o.verification.fields.value).toEqual({
      status: "failed",
      issue: "quote_not_on_page",
    });
    expect(o.verification.status).toBe("failed");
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
      {
        pages: new Map([[20, { page: 20, text: "...", tables: [table] }]]),
        documentPages: 20,
        producer: "test",
      },
    );
    const [o] = result.observations;
    expect(o.verification.fields).toEqual({
      value: { status: "verified", method: "exact_cell" },
      category: { status: "verified", method: "row_label" },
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
      {
        pages: new Map([[9, { page: 9, text: source, tables: [] }]]),
        documentPages: 9,
        producer: "test",
      },
    );
    expect(result.observations.map((o) => o.verification.fields)).toEqual([
      { value: { status: "verified", method: "in_quote" } },
      { value: { status: "verified", method: "in_quote" } },
    ]);
    expect(result.issues).toEqual([]);
  });
});
