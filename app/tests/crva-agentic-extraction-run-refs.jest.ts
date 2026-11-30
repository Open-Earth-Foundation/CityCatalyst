import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "@jest/globals";

function runRefs(...args: string[]) {
  return spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "scripts/crva-agentic-extraction/run-agentic-refs.ts",
      ...args,
    ],
    { encoding: "utf8", timeout: 10_000 },
  );
}

const QUOTE = "The coastline defines the boundary of the city.";

async function recoveryFixture(
  test: (dir: string, args: string[]) => Promise<void>,
) {
  const dir = await mkdtemp(path.join(os.tmpdir(), "crva-recovery-"));
  try {
    const ocr = path.join(dir, "ocr");
    await mkdir(ocr);
    await writeFile(
      path.join(ocr, "ocr.json"),
      JSON.stringify({
        file: "report.pdf",
        pageCount: 1,
        ocrModel: "test",
        figures: [],
        partRanges: [],
      }),
    );
    await writeFile(path.join(ocr, "page-001.md"), QUOTE);
    await test(dir, [
      "--city",
      "test",
      "--pdf",
      "report.pdf",
      "--ocr",
      ocr,
      "--results-dir",
      dir,
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function save(dir: string, name: string, data: unknown) {
  await writeFile(path.join(dir, name), JSON.stringify(data));
}

const found = (value: string | null) => ({
  execution_status: "completed",
  result:
    value === null
      ? { data: {}, fields: [] }
      : {
          data: { "A1.1": [value] },
          fields: [
            {
              field_id: "/A1.1/0",
              status: "found",
              observations: [{ evidence: [{ pdf_page: 1, quote: QUOTE }] }],
            },
          ],
        },
});

const savedPlan = {
  groupsMode: false,
  runs: 3,
  combine: "vote",
  referenceMode: "union",
  jobIds: ["single-1", "single-2", "single-3"],
};

describe("run-agentic-refs CLI", () => {
  it("rejects an invalid reference mode before reading inputs", () => {
    const result = runRefs(
      "--city",
      "test",
      "--pdf",
      "missing.pdf",
      "--ocr",
      "missing-ocr",
      "--reference-mode",
      "invalid",
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      "--reference-mode must be union or replace",
    );
  });

  it("recovers a three-job vote with a missing middle job", async () => {
    await recoveryFixture(async (dir, args) => {
      await save(dir, "run-plan.json", savedPlan);
      await save(dir, "result-single-1.json", found("Coastline"));
      await save(dir, "result-single-3.json", found("Coastline"));
      const result = runRefs(...args);
      expect(result.stderr).toContain("Missing results: single-2");
      expect(result.status).toBe(0);
      const run = JSON.parse(
        await readFile(path.join(dir, "run-1.json"), "utf8"),
      );
      expect(run.stats).toMatchObject({
        status: "ok",
        extractionJobs: { completed: 2, expected: 3 },
        llmCalls: 2,
      });
      expect(run.bundle.values.map((v: { value: string }) => v.value)).toEqual([
        "Coastline",
      ]);
      expect(run.agentic.jobs[1]).toMatchObject({
        group: "single-2",
        status: "missing",
      });
      const part3 = JSON.parse(
        await readFile(path.join(dir, "part-3.json"), "utf8"),
      );
      expect(part3.stats.run).toBe(3);
    });
  });

  it("recovers from the saved plan after the previous summary was interrupted", async () => {
    await recoveryFixture(async (dir, args) => {
      await save(dir, "run-plan.json", savedPlan);
      await writeFile(path.join(dir, "run-1.json"), '{"stats":');
      for (const id of savedPlan.jobIds) {
        await save(dir, `result-${id}.json`, found("Coastline"));
      }
      const result = runRefs(...args);
      expect(result.status).toBe(0);
      expect(result.stderr).toContain("Ignoring invalid run-1.json");
      const run = JSON.parse(
        await readFile(path.join(dir, "run-1.json"), "utf8"),
      );
      expect(run.stats.extractionJobs).toEqual({ completed: 3, expected: 3 });
    });
  });

  it("reuses saved union and replace modes even when all result files exist", async () => {
    await recoveryFixture(async (dir, args) => {
      await save(dir, "run-plan.json", {
        ...savedPlan,
        combine: "union",
        referenceMode: "replace",
      });
      await save(dir, "result-single-1.json", found("Coastline"));
      await save(dir, "result-single-2.json", found(null));
      await save(dir, "result-single-3.json", found(null));
      const result = runRefs(...args);
      expect(result.stderr).toBe("");
      expect(result.status).toBe(0);
      const run = JSON.parse(
        await readFile(path.join(dir, "run-1.json"), "utf8"),
      );
      expect(run.agentic.referenceMode).toBe("replace");
      expect(run.bundle.values).toHaveLength(1);
      const conflict = runRefs(...args, "--combine", "vote");
      expect(conflict.status).toBe(1);
      expect(conflict.stderr).toContain(
        "--combine conflicts with saved run plan",
      );
    });
  });

  it("uses the previous harness plan for legacy folders and asks for flags if absent", async () => {
    await recoveryFixture(async (dir, args) => {
      for (const id of savedPlan.jobIds)
        await save(dir, `result-${id}.json`, found(null));
      const missing = runRefs(...args);
      expect(missing.status).toBe(1);
      expect(missing.stderr).toContain("Supply the original --runs");
      await save(dir, "run-1.json", {
        agentic: {
          mode: "single",
          plan: { runs: 3, combine: "union" },
          referenceMode: "replace",
        },
      });
      const result = runRefs(...args);
      expect(result.status).toBe(0);
      const run = JSON.parse(
        await readFile(path.join(dir, "run-1.json"), "utf8"),
      );
      expect(run.agentic.plan.combine).toBe("union");
      expect(run.agentic.referenceMode).toBe("replace");
    });
  });

  it("uses explicit original settings when legacy recovery guessed the job count", async () => {
    await recoveryFixture(async (dir, args) => {
      for (const id of savedPlan.jobIds)
        await save(dir, `result-${id}.json`, found("Coastline"));
      await save(dir, "run-1.json", {
        agentic: {
          mode: "single",
          plan: { runs: 2, combine: "union" },
          referenceMode: "union",
          recovered: true,
        },
      });
      const result = runRefs(
        ...args,
        "--runs",
        "3",
        "--combine",
        "vote",
        "--reference-mode",
        "union",
      );
      expect(result.status).toBe(0);
      const plan = JSON.parse(
        await readFile(path.join(dir, "run-plan.json"), "utf8"),
      );
      expect(plan).toEqual(savedPlan);
      const run = JSON.parse(
        await readFile(path.join(dir, "run-1.json"), "utf8"),
      );
      expect(run.stats.extractionJobs).toEqual({ completed: 3, expected: 3 });
    });
  });
});
