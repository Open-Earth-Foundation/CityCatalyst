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
import { AFFIRMED_TEXT } from "./fixtures/interpretations";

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
  printed: { value },
  claimEvidence: { value: evidenceId },
  componentOf: null,
  group,
  interpretation: AFFIRMED_TEXT,
});

const MERI_DESCRIPTION =
  "moderates summer heat, but autumn storms push water into low-lying districts";
const LOWMOOR_DESCRIPTION =
  "Many informal settlements sit on the banks of the Lowmoor channel, which floods often";

/**
 * Two water bodies of A2.1b, each part citing its own evidence, interleaved:
 * neither the order of the observations nor of the parts pairs them.
 */
function twoRivers(
  overrides: { lowmoorDescriptionEvidence?: Evidence } = {},
): CandidateOutput {
  return {
    observations: [
      observation(
        "A2.1b.description",
        LOWMOOR_DESCRIPTION,
        "ev_lowmoor_description",
        1,
      ),
      observation("A2.1b.name", "River Meri", "ev_meri_name", 0),
      observation(
        "A1.1",
        "the City of Riverton within its official administrative boundary",
        "ev_boundary",
        null,
      ),
      observation("A2.1b.name", "Lowmoor channel", "ev_lowmoor_name", 1),
      observation(
        "A2.1b.description",
        MERI_DESCRIPTION,
        "ev_meri_description",
        0,
      ),
    ],
    evidence: [
      evidence("ev_boundary", 8, BOUNDARY),
      evidence("ev_meri_name", 14, MERI),
      evidence("ev_meri_description", 14, MERI),
      evidence("ev_lowmoor_name", 15, LOWMOOR),
      overrides.lowmoorDescriptionEvidence ??
        evidence("ev_lowmoor_description", 15, LOWMOOR),
    ],
    pagesReviewed: [
      { fieldId: "A1.1", pages: [8] },
      { fieldId: "A2.1b.name", pages: [14, 15] },
      { fieldId: "A2.1b.description", pages: [14, 15] },
    ],
  };
}

function run(candidates: unknown) {
  const adapter = crvaLikeAdapter;
  const parsed = parseCandidates(adapter, candidates);
  const verification = verifyObservations(
    parsed.output,
    PAGE_TEXT.pages,
    defaultTextMatch,
    adapter.fields,
  );
  const conversion = convertObservations(parsed, verification, adapter);
  return buildCheckedResult({
    runId: "run-1",
    source: { documentId: "doc-1", version: 1 },
    adapter,
    parsed,
    verification,
    conversion,
    pageText: PAGE_TEXT,
    lineage: {
      rawOutputRef: "extraction:run-1:1",
      verificationRef: "verification:run-1:1",
      conversionRef: "conversion:run-1:1",
    },
  });
}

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
    expect(
      result.observations.map((o) => [
        displayKey(o.fieldId, o.group),
        o.verification.status,
      ]),
    ).toEqual([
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
        name: "River Meri",
        description: MERI_DESCRIPTION,
        statuses: { name: "verified", description: "verified" },
      },
      {
        name: "Lowmoor channel",
        description: LOWMOOR_DESCRIPTION,
        statuses: { name: "verified", description: "verified" },
      },
    ]);
  });

  it("fails only the description that cites the wrong quote; its name stays verified", () => {
    // The Lowmoor description cites the River Meri sentence on page 15,
    // where that sentence is not printed.
    const result = run(
      twoRivers({
        lowmoorDescriptionEvidence: evidence(
          "ev_lowmoor_description",
          15,
          MERI,
        ),
      }),
    );
    const [lowmoorDescription] = result.observations;
    expect(lowmoorDescription.verification.fields.value).toEqual({
      status: "failed",
      issue: "quote_not_on_page",
    });
    expect(result.issues).toEqual([
      {
        id: "i1",
        code: "quote_not_on_page",
        observationId: "obs_1",
        field: "value",
      },
    ]);
    expect(assembleGroups(result)).toEqual([
      {
        name: "River Meri",
        description: MERI_DESCRIPTION,
        statuses: { name: "verified", description: "verified" },
      },
      {
        name: "Lowmoor channel",
        description: LOWMOOR_DESCRIPTION,
        statuses: { name: "verified", description: "failed" },
      },
    ]);
    expect(result.qualityStatus).toBe("failed");
  });

  it("sends a grouped part without a group index to review and leaves it out of the rebuilt items", () => {
    const candidates = twoRivers();
    candidates.observations[3] = { ...candidates.observations[3], group: null };
    const result = run(candidates);
    const lowmoorName = result.observations[3];
    expect(lowmoorName.group).toBeNull();
    expect(lowmoorName.verification.fields.value).toEqual({
      status: "needs_review",
      issue: "visual_review_required",
    });
    expect(lowmoorName.verification.status).toBe("needs_review");
    expect(result.issues).toEqual([
      {
        id: "i1",
        code: "visual_review_required",
        observationId: "obs_4",
        field: "value",
        detail: { fieldGroup: "A2.1b", group: null },
      },
    ]);
    expect(assembleGroups(result)[1]).toEqual({
      name: null,
      description: LOWMOOR_DESCRIPTION,
      statuses: { name: null, description: "verified" },
    });
  });

  it.each([
    ["an ungrouped field with a group index", 2, 0],
    ["a grouped part with a negative group index", 1, -1],
  ])("sends %s to review", (_, index, group) => {
    const candidates = twoRivers();
    candidates.observations[index] = {
      ...candidates.observations[index],
      group,
    };
    const result = run(candidates);
    const o = result.observations[index];
    expect(o.verification.fields.value).toEqual({
      status: "needs_review",
      issue: "visual_review_required",
    });
    expect(o.verification.status).toBe("needs_review");
    expect(result.issues.map((i) => [i.code, i.observationId])).toEqual([
      ["visual_review_required", `obs_${index + 1}`],
    ]);
  });

  it("never improves a failed part when its group index is missing too", () => {
    const candidates = twoRivers({
      lowmoorDescriptionEvidence: evidence("ev_lowmoor_description", 15, MERI),
    });
    candidates.observations[0] = { ...candidates.observations[0], group: null };
    const o = run(candidates).observations[0];
    expect(o.verification.fields.value).toEqual({
      status: "failed",
      issue: "quote_not_on_page",
    });
    expect(o.verification.status).toBe("failed");
  });
});
