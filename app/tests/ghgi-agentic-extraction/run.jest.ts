import { describe, expect, it, jest } from "@jest/globals";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";
import { readRowsDir } from "@/backend/ingestion-benchmark/pipelines/rows-dir";
import {
  HELD_OUT,
  loadCases,
  type HarnessCase,
} from "../../scripts/ghgi-agentic-extraction/inputs";
import {
  clientArgs,
  dryRunMayWrite,
  envelopeOutcome,
  fillUnknownPages,
  estimate,
  ledgerStatusFor,
  lockAction,
  manifestEntries,
  nextAction,
  overCap,
  pageCount,
  pagesLine,
  recoverUncertain,
  rejectAttempt,
  requeueAttempt,
  SubmitRefused,
  resolvePdfs,
  schedule,
  selectCases,
  settleAttempt,
  startLedger,
  startRun,
  submitOutcome,
  takeLock,
  writeManifest,
  type Args,
  type LedgerEntry,
} from "../../scripts/ghgi-agentic-extraction/run";

const MANIFEST = path.resolve("benchmarks/pdf/cases.json");
const tmp = () => mkdtempSync(path.join(os.tmpdir(), "ghgi-run-"));
const sha256 = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");

function entry(over: Partial<LedgerEntry>): LedgerEntry {
  return {
    caseId: "C-027",
    attempt: 1,
    status: "pending",
    jobId: null,
    submittedAt: null,
    finishedAt: null,
    costUsd: null,
    ...over,
  };
}

/** One-row envelope with an invented city and invented numbers. */
const SYNTHETIC_ENVELOPE = {
  job_id: "job-test",
  execution_status: "completed",
  version: "gpt-6.1-sol",
  usage: {
    input_tokens: 1_000_000,
    output_tokens: 10_000,
    input_tokens_details: { cached_tokens: 900_000 },
  },
  result: {
    data: {
      city: "Testville",
      reporting_year: 2031,
      reported_total_tco2e: 1234.5,
      total_basis: "invented",
      reported_gross_total_tco2e: 1234.5,
      reported_net_total_tco2e: null,
      reported_removals_tco2e: null,
      total_kind: "gross",
      reconciliation_tolerance_tco2e: null,
      rows: [
        {
          source_label: "Invented stationary energy",
          gpc_ref: "I.1",
          scope: 1,
          emissions_tco2e: 1234.5,
          notation_key: null,
          row_role: "emission",
          total_inclusion: "included",
          scope_basis: "explicit",
        },
      ],
    },
  },
};

describe("selectCases", () => {
  it("needs --final-test for the held-out set", () => {
    expect(() => selectCases(null, false)).toThrow(
      "the held-out set needs --final-test",
    );
    expect(() => selectCases(["C-027"], false)).toThrow(
      "the held-out set needs --final-test",
    );
  });

  it("returns the nine held-out ids", () => {
    expect(selectCases(null, true)).toEqual(HELD_OUT);
    expect(selectCases(["C-034"], true)).toEqual(["C-034"]);
  });

  it("refuses a repeated case id before anything is planned", () => {
    expect(() => selectCases(["C-027", "C-028", "C-027"], true)).toThrow(
      "duplicate case id: C-027",
    );
  });

  it("refuses a case outside the held-out set", () => {
    expect(() => selectCases(["C-015"], true)).toThrow(
      "C-015 is not a held-out case",
    );
  });
});

describe("resolvePdfs", () => {
  const cases = loadCases(MANIFEST, HELD_OUT);

  it("finds each PDF in the first folder that has it", () => {
    const a = tmp();
    const b = tmp();
    for (const c of cases) writeFileSync(path.join(b, c.fileName), "");
    writeFileSync(path.join(a, cases[0].fileName), "");
    const pdfs = resolvePdfs(cases, [a, b]);
    expect(pdfs[cases[0].id]).toBe(path.join(a, cases[0].fileName));
    expect(pdfs[cases[1].id]).toBe(path.join(b, cases[1].fileName));
  });

  it("lists every missing PDF in one error, before any paid call", () => {
    const dir = tmp();
    const missing = ["C-034", "C-035"];
    for (const c of cases)
      if (!missing.includes(c.id))
        writeFileSync(path.join(dir, c.fileName), "");
    let message = "";
    try {
      resolvePdfs(cases, [dir]);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("PDF not found for C-034: Worcester 2023.pdf");
    const montevideo = cases.find((c) => c.id === "C-035") as HarnessCase;
    expect(message).toContain(
      `PDF not found for C-035: ${montevideo.fileName}`,
    );
  });
});

describe("clientArgs", () => {
  it("passes the study settings in order, with Mistral OCR off", () => {
    const args = clientArgs({
      city: "C-027 · X · 2020 · canonical",
      pdf: "a.pdf",
      schema: "s.json",
      prompt: "p.md",
      out: "o.json",
    });
    expect(args).toEqual([
      "-m",
      "examples.extract",
      "--city",
      "C-027 · X · 2020 · canonical",
      "--city-pdf",
      "a.pdf",
      "--schema",
      "s.json",
      "--user-prompt-file",
      "p.md",
      "--auto-repair",
      "--max-repairs",
      "3",
      "--base-url",
      "http://127.0.0.1:8080",
      "--timeout",
      "7200",
      "--output",
      "o.json",
    ]);
    expect(args).not.toContain("--mistral-ocr");
  });
});

describe("nextAction", () => {
  it("submits only pending attempts and never resubmits", () => {
    expect(nextAction(entry({ status: "pending" }))).toBe("submit");
    expect(
      nextAction(entry({ status: "submission_uncertain", jobId: null })),
    ).toBe("stop");
    expect(
      nextAction(entry({ status: "submission_uncertain", jobId: "j1" })),
    ).toBe("resume");
    expect(nextAction(entry({ status: "running", jobId: "j1" }))).toBe(
      "resume",
    );
    expect(nextAction(entry({ status: "completed", jobId: "j1" }))).toBe(
      "skip",
    );
    expect(nextAction(entry({ status: "failed", jobId: "j1" }))).toBe("skip");
  });
});

describe("ledgerStatusFor", () => {
  it("maps only completed to completed", () => {
    expect(ledgerStatusFor("completed")).toBe("completed");
    for (const s of ["failed", "cancelled", "timeout", "repair_error"])
      expect(ledgerStatusFor(s)).toBe("failed");
  });
});

describe("overCap", () => {
  it("sums known costs and compares with the cap", () => {
    const costs = (...c: (number | null)[]) =>
      c.map((costUsd, i) => entry({ attempt: i + 1, costUsd }));
    expect(overCap(costs(10, 9, null), 25)).toBe(false);
    expect(overCap(costs(10, 9, 7), 25)).toBe(true);
  });
});

describe("estimate", () => {
  it("scales per-page usage by attempts at 94% cached input", () => {
    const e = estimate([30], 3);
    const input = 3 * (889389 + 30460 * 30);
    expect(e.inputTokens).toBe(input);
    expect(e.outputTokens).toBe(3 * 16457);
    const cost =
      ((input * 0.06) / 1e6) * 2.0 +
      ((input * 0.94) / 1e6) * 0.1 +
      ((3 * 16457) / 1e6) * 10.0;
    expect(Math.abs(e.costUsd - cost)).toBeLessThan(0.01);
  });
});

describe("writeManifest", () => {
  it("writes a rows folder the benchmark loader reads", () => {
    const dir = tmp();
    mkdirSync(path.join(dir, "results"));
    const file = "results/C-027-attempt-1.json";
    writeFileSync(path.join(dir, file), JSON.stringify(SYNTHETIC_ENVELOPE));
    const pdf = path.join(dir, "invented.pdf");
    writeFileSync(pdf, "%PDF-invented");
    writeManifest(dir, "w0-final", [
      { caseId: "C-027", attempt: 1, file, pdf },
    ]);

    const manifest = JSON.parse(
      readFileSync(path.join(dir, "manifest.json"), "utf8"),
    );
    expect(manifest.study).toBe("ghgi-heldout-baseline");
    expect(manifest.stage).toBe("w0-final");
    expect(manifest.entries).toEqual([
      {
        case_id: "C-027",
        attempt: 1,
        file,
        sha256: sha256(readFileSync(path.join(dir, file))),
        source_pdf_sha256: sha256("%PDF-invented"),
      },
    ]);

    const rows = readRowsDir(dir);
    expect(rows.info).toEqual({
      study: "ghgi-heldout-baseline",
      stage: "w0-final",
    });
    const read = rows.get("C-027", 1);
    expect(read.data.rows).toHaveLength(1);
    expect(read.sourcePdfSha256).toBe(sha256("%PDF-invented"));
  });
});

describe("envelopeOutcome", () => {
  it("reads only status, usage, cost_usd and version", () => {
    const outcome = envelopeOutcome(SYNTHETIC_ENVELOPE);
    // 100k uncached at $2, 900k cached at $0.1, 10k output at $10.
    expect(outcome.costUsd).toBeCloseTo(0.2 + 0.09 + 0.1, 6);
    expect(outcome).toEqual({
      status: "completed",
      costUsd: outcome.costUsd,
      inputTokens: 1_000_000,
      outputTokens: 10_000,
    });
    expect(JSON.stringify(outcome)).not.toContain("Testville");
  });

  it("prefers the envelope's own cost and maps other statuses to failed", () => {
    const outcome = envelopeOutcome({
      ...SYNTHETIC_ENVELOPE,
      execution_status: "repair_error",
      cost_usd: 1.5,
    });
    expect(outcome.status).toBe("failed");
    expect(outcome.costUsd).toBe(1.5);
  });

  it("treats a missing status as failed", () => {
    expect(envelopeOutcome({ result: null }).status).toBe("failed");
  });
});

describe("settleAttempt", () => {
  const submitted = entry({
    status: "running",
    jobId: "j1",
    submittedAt: "2026-12-01T00:00:00.000Z",
  });

  it("a client error after acceptance leaves the job to resume, never to resubmit", () => {
    const settled = settleAttempt(submitted, { jobId: "j1", envelope: null });
    expect(settled.status).toBe("running");
    expect(settled.jobId).toBe("j1");
    expect(nextAction(settled)).toBe("resume");
  });

  it("no job ID and no envelope stays uncertain and stops the next start", () => {
    const settled = settleAttempt(
      entry({ status: "submission_uncertain", submittedAt: "x" }),
      { jobId: null, envelope: null },
    );
    expect(settled.status).toBe("submission_uncertain");
    expect(nextAction(settled)).toBe("stop");
  });

  it("a saved non-completed envelope is failed and never rerun", () => {
    const settled = settleAttempt(submitted, {
      jobId: "j1",
      envelope: { execution_status: "cancelled", cost_usd: 0.4 },
      now: "2026-12-01T01:00:00.000Z",
    });
    expect(settled).toMatchObject({
      status: "failed",
      costUsd: 0.4,
      finishedAt: "2026-12-01T01:00:00.000Z",
    });
    expect(nextAction(settled)).toBe("skip");
    expect(
      manifestEntries([settled], { "C-027": "a.pdf" }).map((m) => m.file),
    ).toEqual(["results/C-027-attempt-1.json"]);
  });
});

describe("startLedger", () => {
  it("creates one pending entry per case and attempt", () => {
    const ledger = startLedger(null, ["C-027", "C-028"], 2);
    expect(ledger.map((e) => `${e.caseId}/${e.attempt}/${e.status}`)).toEqual([
      "C-027/1/pending",
      "C-027/2/pending",
      "C-028/1/pending",
      "C-028/2/pending",
    ]);
  });

  it("keeps the saved states on a second start", () => {
    const saved = [
      entry({ attempt: 1, status: "completed", jobId: "a", costUsd: 1 }),
      entry({ attempt: 2, status: "running", jobId: "b" }),
    ];
    expect(startLedger(saved, ["C-027"], 2)).toEqual(saved);
  });

  it("refuses a folder started with other cases or attempts", () => {
    const saved = [entry({ attempt: 1 }), entry({ attempt: 2 })];
    expect(() => startLedger(saved, ["C-027"], 3)).toThrow(
      "other cases or attempts",
    );
  });
});

describe("schedule", () => {
  function fakeRunner(cost: number) {
    const submitted: string[] = [];
    const resumed: string[] = [];
    const id = (e: LedgerEntry) => `${e.caseId}/${e.attempt}`;
    return {
      submitted,
      resumed,
      submit: async (e: LedgerEntry) => {
        submitted.push(id(e));
        await new Promise((r) => setTimeout(r, 1));
        Object.assign(e, { status: "completed", jobId: id(e), costUsd: cost });
      },
      resume: async (e: LedgerEntry) => {
        resumed.push(id(e));
        await new Promise((r) => setTimeout(r, 1));
        Object.assign(e, { status: "completed", costUsd: cost });
      },
    };
  }

  it("a second start skips completed attempts and resumes running ones", async () => {
    const ledger = [
      entry({ attempt: 1, status: "completed", jobId: "a", costUsd: 1 }),
      entry({ attempt: 2, status: "running", jobId: "b" }),
      entry({ attempt: 3 }),
    ];
    const runner = fakeRunner(1);
    const result = await schedule({
      ledger,
      capUsd: 25,
      parallel: 3,
      ...runner,
    });
    expect(runner.resumed).toEqual(["C-027/2"]);
    expect(runner.submitted).toEqual(["C-027/3"]);
    expect(result).toEqual({ stopReason: null, notRun: [] });
  });

  it("stops submitting once the cap is passed, while in-flight attempts finish", async () => {
    const ledger = startLedger(null, ["C-027", "C-028"], 3);
    const runner = fakeRunner(13);
    const result = await schedule({
      ledger,
      capUsd: 25,
      parallel: 1,
      ...runner,
    });
    expect(runner.submitted).toEqual(["C-027/1", "C-027/2"]);
    expect(result.stopReason).toBe("cap");
    expect(result.notRun.map((e) => `${e.caseId}/${e.attempt}`)).toEqual([
      "C-027/3",
      "C-028/1",
      "C-028/2",
      "C-028/3",
    ]);
  });

  it("over the cap with attempts in flight: resumes them, submits nothing", async () => {
    const ledger = [
      entry({ attempt: 1, status: "completed", jobId: "a", costUsd: 26 }),
      entry({ attempt: 2, status: "running", jobId: "b" }),
      entry({ attempt: 3 }),
    ];
    const runner = fakeRunner(1);
    const result = await schedule({
      ledger,
      capUsd: 25,
      parallel: 3,
      ...runner,
    });
    expect(runner.resumed).toEqual(["C-027/2"]);
    expect(runner.submitted).toEqual([]);
    expect(result.stopReason).toBe("cap");
  });

  it("an uncertain submission stops all new submits", async () => {
    const ledger = [
      entry({ attempt: 1, status: "submission_uncertain", submittedAt: "x" }),
      entry({ attempt: 2, status: "running", jobId: "b" }),
      entry({ attempt: 3 }),
    ];
    const runner = fakeRunner(1);
    const result = await schedule({
      ledger,
      capUsd: 25,
      parallel: 3,
      ...runner,
    });
    expect(runner.submitted).toEqual([]);
    expect(runner.resumed).toEqual(["C-027/2"]);
    expect(result.stopReason).toBe("uncertain");
    expect(result.notRun.map((e) => e.attempt)).toEqual([1, 3]);
  });

  it("an uncertain submit during the run stops new submits; in-flight ones finish", async () => {
    const ledger = startLedger(null, ["C-027"], 4);
    const submitted: number[] = [];
    const result = await schedule({
      ledger,
      capUsd: 25,
      parallel: 2,
      submit: async (e) => {
        submitted.push(e.attempt);
        if (e.attempt === 1) {
          // Client ended without a job ID (upload timeout, service down).
          await new Promise((r) => setTimeout(r, 1));
          Object.assign(e, { status: "submission_uncertain", jobId: null });
          throw new Error("client exited with 1");
        }
        await new Promise((r) => setTimeout(r, 30));
        Object.assign(e, { status: "completed", jobId: "j2", costUsd: 1 });
      },
      resume: async () => {
        throw new Error("not expected");
      },
      log: () => {},
    });
    expect(submitted).toEqual([1, 2]);
    expect(ledger[1].status).toBe("completed");
    expect(result.stopReason).toBe("uncertain");
    expect(result.notRun.map((e) => e.attempt)).toEqual([1, 3, 4]);
    expect(ledger.slice(2).map((e) => e.status)).toEqual([
      "pending",
      "pending",
    ]);
  });

  it("never reruns a failed attempt", async () => {
    const ledger = [entry({ status: "failed", jobId: "a", costUsd: 1 })];
    const runner = fakeRunner(1);
    await schedule({ ledger, capUsd: 25, parallel: 3, ...runner });
    expect(runner.submitted).toEqual([]);
    expect(runner.resumed).toEqual([]);
  });

  it("an error in one attempt leaves its state and does not stop the others", async () => {
    const ledger = startLedger(null, ["C-027"], 2);
    const submitted: number[] = [];
    await schedule({
      ledger,
      capUsd: 25,
      parallel: 1,
      submit: async (e) => {
        submitted.push(e.attempt);
        if (e.attempt === 1) {
          Object.assign(e, { status: "running", jobId: "j1" });
          throw new Error("client crashed");
        }
        Object.assign(e, { status: "completed", costUsd: 1 });
      },
      resume: async () => {
        throw new Error("not expected");
      },
      log: () => {},
    });
    expect(submitted).toEqual([1, 2]);
    expect(ledger[0].status).toBe("running");
  });
});

describe("lockAction", () => {
  it("acquires a free lock", () => {
    expect(lockAction(null)).toBe("acquire");
  });

  it("refuses a live runner's lock and takes over a dead one's", () => {
    expect(lockAction({ pid: 4242, alive: true, ageMs: 60_000 })).toBe(
      "refuse",
    );
    expect(lockAction({ pid: 4242, alive: false, ageMs: 60_000 })).toBe(
      "take over",
    );
  });

  it("refuses an unparseable lock while it may still be being written", () => {
    expect(lockAction({ pid: null, alive: false, ageMs: 2_000 })).toBe(
      "refuse",
    );
    expect(lockAction({ pid: null, alive: false, ageMs: 60_000 })).toBe(
      "take over",
    );
  });
});

describe("recoverUncertain", () => {
  it("resumes an uncertain attempt whose detached client logged its job ID later", () => {
    const ledger = [
      entry({ attempt: 1, status: "submission_uncertain", submittedAt: "x" }),
      entry({ attempt: 2, status: "submission_uncertain", submittedAt: "x" }),
      entry({ attempt: 3, status: "completed", jobId: "a" }),
    ];
    const logs: Record<number, string | null> = {
      1: "INFO Accepted job job-77; save this ID to resume polling",
      2: "INFO uploading",
      3: null,
    };
    const recovered = recoverUncertain(ledger, (e) => logs[e.attempt]);
    expect(recovered.resumed.map((e) => e.attempt)).toEqual([1]);
    expect(recovered.rejected).toEqual([]);
    expect(ledger[0]).toMatchObject({ status: "running", jobId: "job-77" });
    expect(nextAction(ledger[0])).toBe("resume");
    expect(nextAction(ledger[1])).toBe("stop");
  });
});

const POST_422 =
  'INFO HTTP Request: POST http://127.0.0.1:8080/v1/extractions "HTTP/1.1 422 Unprocessable Entity"';

describe("submitOutcome", () => {
  it("reads a 4xx answer to the submit POST as a definite rejection", () => {
    const log = `${POST_422}
Traceback (most recent call last):
httpx.HTTPStatusError: Client error '422 Unprocessable Entity' for url 'http://127.0.0.1:8080/v1/extractions'
`;
    expect(submitOutcome(log)).toEqual({ kind: "rejected", status: 422 });
  });

  it("acceptance wins over any 4xx line", () => {
    const accepted =
      "INFO Accepted job sess_x; save this ID to resume polling.";
    expect(
      submitOutcome(
        `INFO HTTP Request: POST http://127.0.0.1:8080/v1/extractions "HTTP/1.1 202 Accepted"
${accepted}
INFO HTTP Request: GET http://127.0.0.1:8080/v1/extractions/sess_x "HTTP/1.1 404 Not Found"`,
      ),
    ).toEqual({ kind: "accepted", jobId: "sess_x" });
    expect(
      submitOutcome(`${POST_422}
${accepted}`),
    ).toEqual({
      kind: "accepted",
      jobId: "sess_x",
    });
  });

  it("anything else is uncertain", () => {
    expect(
      submitOutcome(
        'INFO HTTP Request: POST http://127.0.0.1:8080/v1/extractions "HTTP/1.1 500 Internal Server Error"',
      ),
    ).toEqual({ kind: "uncertain" });
    expect(
      submitOutcome(
        'INFO HTTP Request: GET http://127.0.0.1:8080/v1/extractions/sess_x "HTTP/1.1 404 Not Found"',
      ),
    ).toEqual({ kind: "uncertain" });
    expect(
      submitOutcome(
        'INFO HTTP Request: POST http://127.0.0.1:8080/v1/extractions/sess_x/cancel "HTTP/1.1 404 Not Found"',
      ),
    ).toEqual({ kind: "uncertain" });
    expect(submitOutcome("")).toEqual({ kind: "uncertain" });
    expect(submitOutcome("httpx.ConnectError: [WinError 10061]")).toEqual({
      kind: "uncertain",
    });
    expect(
      submitOutcome(`${POST_422}
${POST_422}`),
    ).toEqual({
      kind: "uncertain",
    });
  });
});

const post = (status: number, text = "X") =>
  `INFO HTTP Request: POST http://127.0.0.1:8080/v1/extractions "HTTP/1.1 ${status} ${text}"`;

describe("submitOutcome by status", () => {
  it("payload statuses are rejections", () => {
    for (const status of [400, 413, 415, 422])
      expect(submitOutcome(post(status))).toEqual({ kind: "rejected", status });
  });

  it("other 4xx are refusals that stop the run", () => {
    for (const status of [401, 403, 429, 404])
      expect(submitOutcome(post(status))).toEqual({ kind: "refused", status });
  });

  it("5xx stays uncertain", () => {
    for (const status of [500, 503])
      expect(submitOutcome(post(status))).toEqual({ kind: "uncertain" });
  });
});

describe("refused submits", () => {
  it("go back to pending, stop new submits, and let in-flight attempts finish", async () => {
    const ledger = startLedger(null, ["C-035"], 4);
    const submitted: number[] = [];
    const result = await schedule({
      ledger,
      capUsd: 25,
      parallel: 2,
      submit: async (e) => {
        submitted.push(e.attempt);
        if (e.attempt === 1) {
          await new Promise((r) => setTimeout(r, 1));
          Object.assign(e, requeueAttempt(e));
          throw new SubmitRefused(401);
        }
        await new Promise((r) => setTimeout(r, 30));
        Object.assign(e, { status: "completed", jobId: "j2", costUsd: 1 });
      },
      resume: async () => {
        throw new Error("not expected");
      },
      log: () => {},
    });
    expect(submitted).toEqual([1, 2]);
    expect(ledger[1].status).toBe("completed");
    expect(result.stopReason).toBe("refused");
    expect(result.refusedStatus).toBe(401);
    expect(result.notRun.map((e) => e.attempt)).toEqual([1, 3, 4]);
    // A later start submits the refused attempt again.
    expect(ledger[0]).toMatchObject({ status: "pending", jobId: null });
    expect(nextAction(ledger[0])).toBe("submit");
  });

  it("a start puts an uncertain entry whose log shows a 401 back to pending", () => {
    const ledger = [
      entry({ status: "submission_uncertain", submittedAt: "x" }),
    ];
    const recovered = recoverUncertain(ledger, () => post(401, "Unauthorized"));
    expect(recovered.requeued).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ status: "pending", submittedAt: null });
  });
});

describe("rejected submits", () => {
  it("are failed with no job, cost 0, a reason, and never retried", () => {
    const rejected = rejectAttempt(
      entry({ status: "submission_uncertain", submittedAt: "x" }),
      422,
      "2026-12-02T00:00:00.000Z",
    );
    expect(rejected).toMatchObject({
      status: "failed",
      jobId: null,
      costUsd: 0,
      finishedAt: "2026-12-02T00:00:00.000Z",
      reason: "rejected_422",
    });
    expect(nextAction(rejected)).toBe("skip");
  });

  it("a start turns an uncertain entry whose log shows a 422 into failed", () => {
    const ledger = [
      entry({ attempt: 1, status: "submission_uncertain", submittedAt: "x" }),
      entry({ attempt: 2 }),
    ];
    const recovered = recoverUncertain(ledger, (e) =>
      e.attempt === 1 ? POST_422 : null,
    );
    expect(recovered.rejected.map((e) => e.attempt)).toEqual([1]);
    expect(ledger[0]).toMatchObject({
      status: "failed",
      reason: "rejected_422",
      costUsd: 0,
    });
    expect(nextAction(ledger[0])).toBe("skip");
    expect(nextAction(ledger[1])).toBe("submit");
  });

  it("the run goes on after a rejection (an uncertain submit would stop it)", async () => {
    const ledger = startLedger(null, ["C-034"], 3);
    const submitted: number[] = [];
    const result = await schedule({
      ledger,
      capUsd: 25,
      parallel: 1,
      submit: async (e) => {
        submitted.push(e.attempt);
        Object.assign(e, rejectAttempt(e, 422));
      },
      resume: async () => {
        throw new Error("not expected");
      },
    });
    expect(submitted).toEqual([1, 2, 3]);
    expect(result).toEqual({ stopReason: null, notRun: [] });
  });

  it("have no manifest entry, and the manifest is still written", () => {
    const dir = tmp();
    mkdirSync(path.join(dir, "results"));
    const file = "results/C-027-attempt-1.json";
    writeFileSync(path.join(dir, file), JSON.stringify(SYNTHETIC_ENVELOPE));
    const pdf = path.join(dir, "invented.pdf");
    writeFileSync(pdf, "%PDF-invented");
    const ledger = [
      entry({ status: "completed", jobId: "a", costUsd: 1 }),
      rejectAttempt(entry({ caseId: "C-034" }), 422),
    ];
    const entries = manifestEntries(ledger, { "C-027": pdf, "C-034": pdf });
    expect(entries.map((e) => e.caseId)).toEqual(["C-027"]);
    writeManifest(dir, "w0-final", entries);
    expect(
      JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")).entries,
    ).toHaveLength(1);
  });
});

describe("takeLock", () => {
  const DEAD_PID = 4_194_303; // above any PID in use

  it("creates the lock with this process's PID", () => {
    const lock = path.join(tmp(), "jobs.lock");
    expect(takeLock(lock)).toBeNull();
    expect(JSON.parse(readFileSync(lock, "utf8")).pid).toBe(process.pid);
  });

  it("refuses a live runner's lock and says how to clear a stale one", () => {
    const lock = path.join(tmp(), "jobs.lock");
    writeFileSync(lock, JSON.stringify({ pid: process.pid, startedAt: "t0" }));
    const refused = takeLock(lock);
    expect(refused).toContain(`PID ${process.pid} (started t0)`);
    expect(refused).toContain("delete jobs.lock and start again");
  });

  it("takes over a dead runner's lock by renaming it away", () => {
    const dir = tmp();
    const lock = path.join(dir, "jobs.lock");
    writeFileSync(lock, JSON.stringify({ pid: DEAD_PID, startedAt: "t0" }));
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(takeLock(lock)).toBeNull();
    spy.mockRestore();
    expect(JSON.parse(readFileSync(lock, "utf8")).pid).toBe(process.pid);
    expect(readdirSync(dir).filter((f) => f.includes(".stale-"))).toHaveLength(
      1,
    );
  });

  it("refuses a young empty lock and takes over an old one", () => {
    const lock = path.join(tmp(), "jobs.lock");
    writeFileSync(lock, "");
    expect(takeLock(lock)).toContain("held by PID unknown");
    const old = new Date(Date.now() - 60_000);
    utimesSync(lock, old, old);
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(takeLock(lock)).toBeNull();
    spy.mockRestore();
    expect(existsSync(lock)).toBe(true);
  });
});

describe("unknown page counts", () => {
  it("estimates an unknown case with the mean of the known ones", () => {
    expect(fillUnknownPages([30, null, 50])).toEqual({
      pages: [30, 40, 50],
      unknown: 1,
    });
    expect(estimate(fillUnknownPages([30, null, 50]).pages, 3)).toEqual(
      estimate([30, 40, 50], 3),
    );
  });

  it("uses 40 pages when no page count is known", () => {
    expect(fillUnknownPages([null, null])).toEqual({
      pages: [40, 40],
      unknown: 2,
    });
  });

  it("marks the case in the dry-run output", () => {
    expect(pagesLine("C-034", 3, null)).toBe(
      "C-034: 3 attempts, pages unknown (encrypted or unreadable PDF); estimated with the mean of the others",
    );
    expect(pagesLine("C-027", 3, 20)).toBe("C-027: 3 attempts, 20 pages");
  });

  it("pageCount reads a PDF and returns null for one it cannot read", async () => {
    const dir = tmp();
    const doc = await PDFDocument.create();
    doc.addPage();
    doc.addPage();
    const good = path.join(dir, "two-pages.pdf");
    writeFileSync(good, await doc.save());
    expect(await pageCount(good)).toBe(2);
    const bad = path.join(dir, "unreadable.pdf");
    writeFileSync(bad, "%PDF-1.7 not a real body %%EOF");
    expect(await pageCount(bad)).toBeNull();
  });
});

describe("start order", () => {
  it("a dry run writes only into a folder no run has started in", () => {
    expect(dryRunMayWrite(false)).toBe(true);
    expect(dryRunMayWrite(true)).toBe(false);
  });

  /** A started run folder with synthetic content. */
  function startedFolder() {
    const out = tmp();
    mkdirSync(path.join(out, "inputs"));
    const ledger = startLedger(null, ["C-027"], 2);
    Object.assign(ledger[0], { status: "completed", jobId: "a", costUsd: 1 });
    writeFileSync(
      path.join(out, "jobs.json"),
      JSON.stringify({ entries: ledger }),
    );
    writeFileSync(
      path.join(out, "run.json"),
      JSON.stringify({
        harnessCommit: "c0",
        sha256: { "inputs/schema.json": "h1" },
      }),
    );
    writeFileSync(path.join(out, "inputs/schema.json"), "old schema");
    const files = ["jobs.json", "run.json", "inputs/schema.json"];
    const snapshot = () =>
      files.map((f) => readFileSync(path.join(out, f)).toString("hex"));
    return { out, snapshot };
  }

  function start(
    out: string,
    hash: string,
    api: (route: string) => Promise<Response>,
  ) {
    const args: Args = {
      finalTest: true,
      cases: ["C-027"],
      attempts: 2,
      mircoDir: "unused",
      out,
      capUsd: 25,
      dryRun: false,
    };
    return startRun({
      args,
      ids: ["C-027"],
      cases: [],
      pdfs: {},
      inputs: { "inputs/schema.json": "new schema" },
      hashes: { "inputs/schema.json": hash },
      pages: {},
      harnessCommit: "c1",
      api,
      python: () => "unused",
      authorized: false,
    });
  }
  const noApi = async (): Promise<Response> => {
    throw new Error("the service must not be called");
  };

  it("a start refused by a live lock reads and writes nothing", async () => {
    const { out, snapshot } = startedFolder();
    writeFileSync(
      path.join(out, "jobs.lock"),
      JSON.stringify({ pid: process.pid, startedAt: "t0" }),
    );
    const before = snapshot();
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await start(out, "h1", noApi)).toBe(2);
    spy.mockRestore();
    expect(snapshot()).toEqual(before);
    expect(existsSync(path.join(out, "jobs.lock"))).toBe(true);
  });

  it("a start refused by the input guard writes nothing and releases the lock", async () => {
    const { out, snapshot } = startedFolder();
    const before = snapshot();
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await start(out, "changed", noApi)).toBe(2);
    spy.mockRestore();
    expect(snapshot()).toEqual(before);
    expect(existsSync(path.join(out, "jobs.lock"))).toBe(false);
  });

  it("a start refused by the config check leaves jobs.json and run.json as they were", async () => {
    const { out, snapshot } = startedFolder();
    const before = snapshot();
    const api = async () =>
      new Response(
        JSON.stringify({
          ready: true,
          model: "other",
          reasoning_effort: "medium",
        }),
      );
    const spy = jest.spyOn(console, "error").mockImplementation(() => {});
    expect(await start(out, "h1", api)).toBe(2);
    spy.mockRestore();
    const after = snapshot();
    expect(after[0]).toBe(before[0]); // jobs.json
    expect(after[1]).toBe(before[1]); // run.json: no resuming commit yet
    expect(existsSync(path.join(out, "jobs.lock"))).toBe(false);
  });
});
