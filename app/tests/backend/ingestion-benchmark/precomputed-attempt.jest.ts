import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { KeyFile } from "@/backend/ingestion-benchmark/answer-keys";
import {
  RowsDirError,
  type EnvelopeRow,
  type ReadEnvelope,
  type RowsDir,
} from "@/backend/ingestion-benchmark/pipelines/rows-dir";
import {
  incompleteRun,
  type CaseResult,
} from "@/backend/ingestion-benchmark/report";
import type { CaseManifestEntry } from "@/backend/ingestion-benchmark/selection";
import { ImportStatusEnum } from "@/util/enums";
import {
  droppedParentRefRows,
  lostRowsByIssue,
  markExtracted,
  reconcileLostRows,
  runPrecomputedAttempt,
} from "../../../scripts/pdf-benchmark/precomputed-attempt";
import type { RunContext } from "../../../scripts/pdf-benchmark/run-case";
import { cases } from "../../helpers/cases";

// The import result approve reads, without a database: the rows the runner
// stored on the file, in order. Loaded lazily by includeHeldRows.
jest.unstable_mockModule("@/backend/ImportResultBuilder", () => ({
  buildImportResult: async (file: {
    mappingConfiguration: { rows: object[] };
  }) => ({
    importResult: {
      rows: file.mappingConfiguration.rows.map((row, rowIndex) => ({
        ...row,
        rowIndex,
      })),
    },
  }),
}));

const row = (over: Partial<EnvelopeRow> = {}): EnvelopeRow => ({
  source_label: "Synthetic label",
  gpc_ref: "I.1.1",
  scope: 1,
  emissions_tco2e: 10,
  notation_key: null,
  row_role: "emission",
  total_inclusion: "included",
  scope_basis: "explicit",
  ...over,
});

const envelope = (
  rows: EnvelopeRow[],
  over: Partial<ReadEnvelope> = {},
): ReadEnvelope => ({
  data: {
    reporting_year: 2020,
    reported_total_tco2e: 100,
    total_basis: null,
    reported_gross_total_tco2e: null,
    reported_net_total_tco2e: null,
    reported_removals_tco2e: null,
    total_kind: "gross",
    reconciliation_tolerance_tco2e: null,
    rows,
  },
  usage: { input_tokens: 3 },
  executionStatus: "completed",
  info: {
    id: "precomputed",
    study: "s",
    stage: "t",
    mode: null,
    version: null,
  },
  costUsd: 0.5,
  sourcePdfSha256: null,
  ...over,
});

const rowsDirOf = (get: RowsDir["get"]): RowsDir => ({
  info: { study: "s", stage: "t" },
  get,
});

type Update = {
  values: Record<string, unknown>;
  where: Record<string, unknown>;
};

/** An in-memory ImportedInventoryFile row; update honours the where clause. */
function fakeFileModel(importStatus: string, mappingConfiguration = {}) {
  const state = { importStatus, mappingConfiguration, s3Key: null };
  const updates: Update[] = [];
  return {
    state,
    updates,
    model: {
      findByPk: async () => state,
      update: async (
        values: Record<string, unknown>,
        options: { where: Record<string, unknown> },
      ) => {
        updates.push({ values, where: options.where });
        const matches =
          options.where.importStatus === undefined ||
          options.where.importStatus === state.importStatus;
        if (matches) Object.assign(state, values);
        return [matches ? 1 : 0];
      },
    },
  };
}

let pdfDir: string;
const entry: CaseManifestEntry = {
  id: "C-T1",
  city: "Synthetic",
  country: "Test",
  year: 2020,
  block: "dev",
  totalOnly: false,
  textTables: true,
  fileName: "synthetic.pdf",
};
const key = { id: "C-T1" } as KeyFile;
const PDF_TEXT = "%PDF-1.4 synthetic";
const pdfSha = createHash("sha256").update(PDF_TEXT).digest("hex");

beforeAll(() => {
  pdfDir = fs.mkdtempSync(path.join(os.tmpdir(), "precomputed-attempt-"));
  fs.writeFileSync(path.join(pdfDir, entry.fileName), PDF_TEXT);
});
afterAll(() => fs.rmSync(pdfDir, { recursive: true, force: true }));

/** A context whose city, inventory and upload are fakes; the file starts pending extraction. */
function fakeContext(
  fileStatus: string = ImportStatusEnum.PENDING_AI_EXTRACTION,
) {
  const file = fakeFileModel(fileStatus);
  const seen = {
    cityCreates: 0,
    uploads: 0,
    approvals: 0,
    cityIdsAtUpload: [] as string[],
  };
  const ctx = {
    db: {
      models: {
        City: {
          create: async (values: { cityId: string }) => {
            seen.cityCreates++;
            return { cityId: values.cityId, addUser: async () => undefined };
          },
        },
        Inventory: {
          create: async (values: { inventoryId: string }) => ({
            inventoryId: values.inventoryId,
          }),
        },
        ImportedInventoryFile: file.model,
      },
    },
    routes: {
      upload: {
        POST: async () => {
          seen.uploads++;
          seen.cityIdsAtUpload = [...ctx.cityIds];
          return Response.json({ data: { id: "file-1" } }, { status: 202 });
        },
      },
      status: {
        GET: async () =>
          Response.json({ data: { importStatus: file.state.importStatus } }),
      },
      // Fails the import at once, so a test can see approve was reached.
      approve: {
        POST: async () => {
          seen.approvals++;
          file.state.importStatus = ImportStatusEnum.FAILED;
          return Response.json({}, { status: 202 });
        },
      },
    },
    config: { pdfDir, answerKeys: "", outRoot: "" },
    ocrRuns: new Map(),
    ocrTexts: new Map(),
    uploadedKeys: [] as string[],
    cityIds: [] as string[],
    importedFileIds: [] as string[],
    restoreAuth: () => undefined,
    cleanedUp: false,
  };
  return { ctx: ctx as unknown as RunContext, raw: ctx, file, seen };
}

describe("markExtracted", () => {
  it(
    "updates only a file still pending extraction",
    () =>
      cases({
        "returns false when the file is no longer pending extraction":
          async () => {
            const file = fakeFileModel(ImportStatusEnum.WAITING_FOR_APPROVAL);
            const db = { models: { ImportedInventoryFile: file.model } };
            const ok = await markExtracted(db as never, "file-1", []);
            expect(ok).toBe(false);
            expect(file.updates[0].where).toEqual({
              id: "file-1",
              importStatus: ImportStatusEnum.PENDING_AI_EXTRACTION,
            });
          },

        "stores the rows, keeps the existing mapping and waits for approval":
          async () => {
            const file = fakeFileModel(ImportStatusEnum.PENDING_AI_EXTRACTION, {
              earlier: true,
            });
            const db = { models: { ImportedInventoryFile: file.model } };
            const rows = [{ gpcRefNo: "I.1.1" }, { gpcRefNo: "I.2.1" }];
            const ok = await markExtracted(
              db as never,
              "file-1",
              rows as never,
            );
            expect(ok).toBe(true);
            const { values } = file.updates[0];
            expect(values).toMatchObject({
              importStatus: ImportStatusEnum.WAITING_FOR_APPROVAL,
              mappingConfiguration: { earlier: true, rows },
              rowCount: 2,
              errorLog: null,
            });
            expect(values.lastUpdated).toBeInstanceOf(Date);
          },
      }),
    30000,
  );
});

describe("runPrecomputedAttempt", () => {
  it(
    "maps rows-folder, storage, mapping and empty-envelope failures to their failure modes",
    () =>
      cases({
        "maps a rows-folder error to setup_error before any upload":
          async () => {
            const { ctx, seen } = fakeContext();
            const rows = rowsDirOf(() => {
              throw new RowsDirError("missing_entry", "case C-T1 attempt 1");
            });
            const run = await runPrecomputedAttempt(
              ctx,
              entry,
              key,
              1,
              rows,
              {},
            );
            expect(run.failureMode).toBe("setup_error");
            expect(run.message).toContain("missing_entry");
            expect(run.missingEnvelope).toBe(true);
            expect(seen.cityCreates).toBe(0);
            expect(seen.uploads).toBe(0);
          },

        "maps an invalid envelope to extraction_error before any upload":
          async () => {
            const { ctx, seen } = fakeContext();
            const rows = rowsDirOf(() => {
              throw new RowsDirError("invalid_envelope", "case C-T1 attempt 1");
            });
            const run = await runPrecomputedAttempt(
              ctx,
              entry,
              key,
              1,
              rows,
              {},
            );
            expect(run.failureMode).toBe("extraction_error");
            expect(run.message).toContain("invalid_envelope");
            expect(run.missingEnvelope).toBeUndefined();
            expect(seen.cityCreates).toBe(0);
            expect(seen.uploads).toBe(0);
          },

        "marks only a missing envelope, not other rows-folder errors":
          async () => {
            const { ctx } = fakeContext();
            const rows = rowsDirOf(() => {
              throw new RowsDirError("hash_mismatch", "case C-T1 attempt 1");
            });
            const run = await runPrecomputedAttempt(
              ctx,
              entry,
              key,
              1,
              rows,
              {},
            );
            expect(run.failureMode).toBe("setup_error");
            expect(run.missingEnvelope).toBeUndefined();
          },

        "gives setup_error when the rows cannot be stored on the file":
          async () => {
            const { ctx, file } = fakeContext(
              ImportStatusEnum.WAITING_FOR_APPROVAL,
            );
            const run = await runPrecomputedAttempt(
              ctx,
              entry,
              key,
              1,
              rowsDirOf(() => envelope([row()])),
              {},
            );
            expect(run.failureMode).toBe("setup_error");
            expect(run.message).toContain("no longer pending_ai_extraction");
            expect(file.state.importStatus).toBe(
              ImportStatusEnum.WAITING_FOR_APPROVAL,
            );
          },

        "maps a mapping failure to extraction_error and fails the file":
          async () => {
            const { ctx, file } = fakeContext();
            const rows = rowsDirOf(() =>
              envelope([row()], { executionStatus: "failed" }),
            );
            const run = await runPrecomputedAttempt(
              ctx,
              entry,
              key,
              1,
              rows,
              {},
            );
            expect(run.failureMode).toBe("extraction_error");
            expect(run.message).toContain("execution status failed");
            expect(run.stageMs.ocr).toBeNull();
            expect(run.stageMs.extraction).toBeNull();
            expect(file.state.importStatus).toBe(ImportStatusEnum.FAILED);
            expect(run.pipeline).toMatchObject({
              executionStatus: "failed",
              costUsd: 0.5,
              costSource: "envelope",
            });
          },

        "maps an envelope without importable rows to zero_rows and fails the file":
          async () => {
            const { ctx, file } = fakeContext();
            const rows = rowsDirOf(() =>
              envelope([row({ row_role: "information" })], { costUsd: null }),
            );
            const run = await runPrecomputedAttempt(
              ctx,
              entry,
              key,
              1,
              rows,
              {},
            );
            expect(run.failureMode).toBe("zero_rows");
            expect(run.zeroRowsReason).toBe("no-importable-rows");
            expect(run.extractedRows).toBe(0);
            expect(file.state.importStatus).toBe(ImportStatusEnum.FAILED);
            expect(file.updates.at(-1)?.where).toEqual({
              id: "file-1",
              importStatus: ImportStatusEnum.PENDING_AI_EXTRACTION,
            });
            expect(run.pipeline).toMatchObject({
              rowsInEnvelope: 1,
              droppedRows: { information: 1 },
              costUsd: null,
              costSource: "none",
              usage: { input_tokens: 3 },
              lostRows: {},
            });
          },
      }),
    90000,
  );

  it("prices the envelope tokens when the envelope has no cost", async () => {
    const { ctx } = fakeContext();
    const rows = rowsDirOf(() =>
      envelope([row({ row_role: "information" })], {
        costUsd: null,
        usage: { input_tokens: 1_000_000, output_tokens: 1_000_000 },
        info: {
          id: "precomputed",
          study: "s",
          stage: "t",
          mode: null,
          version: "fixture/model",
        },
      }),
    );
    // A fixture price, not a real one.
    const prices = {
      models: {
        "fixture/model": {
          inputPerMTok: 1,
          outputPerMTok: 2,
          source: "https://example.test/prices",
          date: "2026-11-18",
        },
      },
    };
    const run = await runPrecomputedAttempt(ctx, entry, key, 1, rows, prices);
    expect(run.pipeline).toMatchObject({ costUsd: 3, costSource: "tokens" });
  });

  it(
    "checks the source PDF hash before the upload",
    () =>
      cases({
        "fails an envelope made from a different PDF before any upload":
          async () => {
            const { ctx, seen } = fakeContext();
            const other = createHash("sha256")
              .update("another edition")
              .digest("hex");
            const rows = rowsDirOf(() =>
              envelope([row()], { sourcePdfSha256: other }),
            );
            const run = await runPrecomputedAttempt(
              ctx,
              entry,
              key,
              1,
              rows,
              {},
            );
            expect(run.failureMode).toBe("setup_error");
            expect(run.message).toBe(
              "source_mismatch: case C-T1 attempt 1, the envelope was made from a different PDF",
            );
            expect(run.missingEnvelope).toBeUndefined();
            expect(run.pipeline).toBeUndefined();
            expect(seen.cityCreates).toBe(0);
            expect(seen.uploads).toBe(0);
          },

        "uploads and records a verified source when the PDF hash matches":
          async () => {
            const { ctx, seen } = fakeContext();
            const rows = rowsDirOf(() =>
              envelope([], { sourcePdfSha256: pdfSha }),
            );
            const run = await runPrecomputedAttempt(
              ctx,
              entry,
              key,
              1,
              rows,
              {},
            );
            expect(seen.uploads).toBe(1);
            expect(run.failureMode).toBe("zero_rows");
            expect(run.pipeline?.sourcePdf).toBe("verified");
          },

        "runs an envelope without a source PDF hash and records it as unverified":
          async () => {
            const { ctx, seen } = fakeContext();
            const rows = rowsDirOf(() => envelope([]));
            const run = await runPrecomputedAttempt(
              ctx,
              entry,
              key,
              1,
              rows,
              {},
            );
            expect(seen.uploads).toBe(1);
            expect(run.pipeline?.sourcePdf).toBe("unverified");
          },
      }),
    45000,
  );

  describe("rows of one reference that disagree on the total", () => {
    // Mirco's review example: I.3.1 = 100 t counted and 20 t explicitly left out.
    const mixed = [
      row({ gpc_ref: "I.3.1", emissions_tco2e: 100 }),
      row({
        gpc_ref: "I.3.1",
        emissions_tco2e: 20,
        total_inclusion: "excluded",
      }),
    ];

    it(
      "end as needs_review until they agree, then go to approve",
      () =>
        cases({
          "end as needs_review before approve, with the reason and no score":
            async () => {
              const { ctx, seen } = fakeContext();
              const run = await runPrecomputedAttempt(
                ctx,
                entry,
                key,
                1,
                rowsDirOf(() => envelope(mixed)),
                {},
              );
              expect(run.failureMode).toBe("needs_review");
              expect(run.ok).toBe(false);
              expect(run.message).toContain(
                "I.3.1 (1 counted, 1 left out of the total)",
              );
              expect(run.heldRowsIncluded).toBe(0);
              expect(run.score).toBeUndefined();
              expect(run.stored).toBeUndefined();
              expect(seen.approvals).toBe(0);
            },

          "go to approve once they agree": async () => {
            const { ctx, seen } = fakeContext();
            const run = await runPrecomputedAttempt(
              ctx,
              entry,
              key,
              1,
              rowsDirOf(() =>
                envelope([
                  mixed[0],
                  { ...mixed[1], total_inclusion: "included" },
                ]),
              ),
              {},
            );
            expect(seen.approvals).toBe(1);
            expect(run.failureMode).toBe("approve_error");
          },
        }),
      30000,
    );
  });

  it("registers its test city before the upload", async () => {
    const { ctx, raw, seen } = fakeContext();
    const rows = rowsDirOf(() => envelope([]));
    await runPrecomputedAttempt(ctx, entry, key, 1, rows, {});
    expect(seen.uploads).toBe(1);
    expect(seen.cityIdsAtUpload).toHaveLength(1);
    expect(seen.cityIdsAtUpload).toEqual(raw.cityIds);
    expect(raw.importedFileIds).toEqual(["file-1"]);
  });
});

describe("droppedParentRefRows", () => {
  const mapped = (over: Record<string, unknown>) =>
    ({
      year: 2020,
      sector: null,
      subsector: null,
      category: "Synthetic label",
      totalCO2e: 10,
      unit: "tCO2e",
      gpcRefNo: "I.3",
      scope: null,
      notationKey: null,
      rowType: "line_item",
      ...over,
    }) as never;

  it("keeps only the unsplit parent-reference rows approve did not store", () =>
    cases({
      "keeps the unsplit I, II and III subsector rows that approve did not store":
        () => {
          const rows = [
            mapped({ gpcRefNo: "I.3", totalCO2e: 40 }),
            mapped({ gpcRefNo: "II.1", scope: "1", totalCO2e: 5 }),
            mapped({ gpcRefNo: "III.2", totalCO2e: null, notationKey: "NO" }),
            mapped({ gpcRefNo: "I.1.1", scope: "1" }),
            mapped({ gpcRefNo: "IV.1" }),
            mapped({ gpcRefNo: null }),
          ];
          expect(droppedParentRefRows(rows, [])).toEqual([
            {
              gpc: "I.3",
              scope: null,
              valueT: 40,
              omit: false,
              notation: null,
            },
            { gpc: "II.1", scope: "1", valueT: 5, omit: false, notation: null },
            {
              gpc: "III.2",
              scope: null,
              valueT: 0,
              omit: false,
              notation: "NO",
            },
          ]);
        },

      "leaves out a parent reference approve stored, and a row with neither value nor notation key":
        () => {
          const stored = [
            {
              gpc: "I.3",
              scope: null,
              valueT: 40,
              omit: false,
              notation: null,
            },
          ];
          expect(
            droppedParentRefRows(
              [
                mapped({ gpcRefNo: "I.3" }),
                mapped({ gpcRefNo: "I.4", totalCO2e: null }),
              ],
              stored,
            ),
          ).toEqual([]);
        },
    }));
});

describe("lostRowsByIssue", () => {
  it("counts the rows approve skips by issue code", () => {
    expect(
      lostRowsByIssue([
        { issue: "gpc-reference-unknown", errors: ["not in taxonomy"] },
        { issue: "gpc-reference-unknown", errors: ["not in taxonomy"] },
        { errors: ["no code"] },
        { issue: "outside-inventory-type" },
        { errors: [] },
      ]),
    ).toEqual({ "gpc-reference-unknown": 2, unknown: 1 });
  });
});

describe("reconcileLostRows", () => {
  const lost = { "gpc-reference-unknown": 2 };
  it("reconciles the counted lost rows with the rows approve skipped", () =>
    cases({
      "keeps the counts when approve skipped the same number": () => {
        expect(reconcileLostRows(lost, 2)).toEqual(lost);
      },
      "flags rows approve skipped beyond the counted ones": () => {
        expect(reconcileLostRows(lost, 3)).toEqual({ ...lost, unexplained: 1 });
      },
      "flags counted rows approve did not skip": () => {
        expect(reconcileLostRows(lost, 1)).toEqual({ ...lost, notSkipped: 1 });
      },
      "leaves the counts alone without a skipped count": () => {
        expect(reconcileLostRows(lost, undefined)).toEqual(lost);
      },
    }));
});

describe("incompleteRun", () => {
  const result = (id: string, missingEnvelope?: true) =>
    ({
      id,
      runs: [
        {
          run: 1,
          failureMode: missingEnvelope ? "setup_error" : "scored",
          ...(missingEnvelope ? { missingEnvelope } : {}),
        },
      ],
    }) as unknown as CaseResult;

  it("marks a run incomplete for missing envelopes, missing inputs or unfinished cases", () =>
    cases({
      "marks a run with a missing envelope incomplete, without --all": () => {
        expect(
          incompleteRun({
            all: false,
            missing: [],
            unfinished: [],
            results: [result("C-T1"), result("C-T2", true)],
          }),
        ).toEqual({
          missing: [{ id: "C-T2", reason: "no envelope in the rows folder" }],
          unfinished: [],
        });
      },

      "leaves a complete run, and a built-in run outside --all, unmarked":
        () => {
          expect(
            incompleteRun({
              all: false,
              missing: [],
              unfinished: ["C-T1"],
              results: [result("C-T1")],
            }),
          ).toBeUndefined();
        },

      "keeps the --all rule for missing inputs and unfinished cases": () => {
        const missing = [{ id: "C-T3", reason: "PDF not found" }];
        expect(
          incompleteRun({
            all: true,
            missing,
            unfinished: ["C-T1"],
            results: [result("C-T1")],
          }),
        ).toEqual({ missing, unfinished: ["C-T1"] });
      },
    }));
});
