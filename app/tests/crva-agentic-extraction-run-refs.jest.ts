import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "@jest/globals";
import { cases } from "./helpers/cases";

// A fixed literal: no value is interpolated into the stub's source text.
const STUB_FETCH =
  'globalThis.fetch = async () => Response.json({ ready: true, model: "gpt-6.1-sol", reasoning_effort: "medium" });';

function runAgentic(...args: string[]) {
  return spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--import",
      `data:text/javascript,${encodeURIComponent(STUB_FETCH)}`,
      "scripts/crva-agentic-extraction/run-agentic.ts",
      ...args,
    ],
    { encoding: "utf8", timeout: 30_000 },
  );
}

function runRefs(...args: string[]) {
  return spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--import",
      `data:text/javascript,${encodeURIComponent(STUB_FETCH)}`,
      "scripts/crva-agentic-extraction/run-agentic-refs.ts",
      ...args,
    ],
    { encoding: "utf8", timeout: 30_000 },
  );
}

// A fixed literal: the offline transport answers the reference mapping call.
const STUB_REFERENCE_LLM = `
  import { createRequire } from "node:module";
  import { pathToFileURL } from "node:url";
  globalThis.fetch = async () => Response.json({ choices: [{ finish_reason: "stop", message: { content: '{"items":[{"index":0,"author":"Example Office","title":"A coast survey","year":2021}]}' } }] });
  const require = createRequire(process.cwd() + "/package.json");
  require("openai/shims/web");
  const webShim = require.resolve("openai/shims/web");
  await import(pathToFileURL(webShim.replace(/\.js$/, ".mjs")).href);
`;

function runRefsWithReferenceLlm(...args: string[]) {
  return spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      "--import",
      `data:text/javascript,${encodeURIComponent(STUB_REFERENCE_LLM)}`,
      "scripts/crva-agentic-extraction/run-agentic-refs.ts",
      ...args,
    ],
    {
      encoding: "utf8",
      timeout: 30_000,
      env: {
        ...process.env,
        LLM_PROVIDER: "openai",
        LLM_CONFIG_PATH: path.resolve("llm_config.yaml"),
        LLM_BASE_URL: "http://127.0.0.1:1/v1",
        OPENAI_API_KEY: "stub-for-offline-tests",
      },
    },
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
    const pdf = path.join(dir, "report.pdf");
    await writeFile(pdf, "original PDF fixture bytes");
    await test(dir, [
      "--city",
      "test",
      "--pdf",
      pdf,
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

async function originalInputs(dir: string) {
  const sha256 = (value: string | Buffer) =>
    createHash("sha256").update(value).digest("hex");
  const ocr = path.join(dir, "ocr");
  const meta = JSON.parse(await readFile(path.join(ocr, "ocr.json"), "utf8"));
  const page = await readFile(path.join(ocr, "page-001.md"), "utf8");
  return {
    pdfSha256: sha256(await readFile(path.join(dir, "report.pdf"))),
    ocrSha256: sha256(JSON.stringify({ ...meta, pages: [[1, page]] })),
  };
}

async function savePlan(dir: string, plan: object) {
  return save(dir, "run-plan.json", {
    ...plan,
    inputs: await originalInputs(dir),
  });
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
  it(
    "checks its arguments and fingerprints a fresh run",
    () =>
      cases([
        [
          "writes both source fingerprints before the extraction client can run",
          async () => {
            await recoveryFixture(async (dir, args) => {
              const city = path.basename(dir);
              const prompts = path.join(dir, "extractor", "prompts");
              const python = path.join(dir, ".venv", "Scripts");
              const reports = path.resolve("reports", "crva-eval", city);
              await mkdir(prompts, { recursive: true });
              await mkdir(python, { recursive: true });
              await writeFile(path.join(python, "python.exe"), "");
              await writeFile(path.join(prompts, "user.md"), "Fixture prompt");
              try {
                runRefs(
                  "--city",
                  city,
                  "--pdf",
                  args[3],
                  "--ocr",
                  args[5],
                  "--pipeline-dir",
                  dir,
                  "--runs",
                  "1",
                );
                const parent = path.join(reports, "agentic-extraction-refs");
                const runs = await readdir(parent);
                expect(runs).toHaveLength(1);
                const plan = JSON.parse(
                  await readFile(
                    path.join(parent, runs[0], "run-plan.json"),
                    "utf8",
                  ),
                );
                expect(plan.inputs).toEqual(await originalInputs(dir));
              } finally {
                await rm(reports, { recursive: true, force: true });
              }
            });
          },
        ],
        [
          "rejects an invalid reference mode before reading inputs",
          () => {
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
          },
        ],
      ]),
    60_000,
  );

  it(
    "recovers saved jobs and enforces the vote quorum",
    () =>
      cases([
        [
          "recovers a three-job vote with a missing middle job",
          async () => {
            await recoveryFixture(async (dir, args) => {
              await savePlan(dir, savedPlan);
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
              expect(run.agentic.inputs).toEqual(await originalInputs(dir));
              expect(
                run.bundle.values.map((v: { value: string }) => v.value),
              ).toEqual(["Coastline"]);
              expect(run.agentic.jobs[1]).toMatchObject({
                group: "single-2",
                status: "missing",
              });
              const part3 = JSON.parse(
                await readFile(path.join(dir, "part-3.json"), "utf8"),
              );
              expect(part3.stats.run).toBe(3);
            });
          },
        ],
        [
          "does not count a malformed completed envelope toward quorum",
          async () => {
            await recoveryFixture(async (dir, args) => {
              await savePlan(dir, savedPlan);
              await save(dir, "result-single-1.json", found("Coastline"));
              await save(dir, "result-single-2.json", {
                execution_status: "completed",
                result: { fields: [] },
              });
              const result = runRefs(...args);
              expect(result.status).toBe(1);
              const run = JSON.parse(
                await readFile(path.join(dir, "run-1.json"), "utf8"),
              );
              expect(run.stats.extractionJobs).toEqual({
                completed: 1,
                expected: 3,
              });
              expect(run.bundle).toBeNull();
            });
          },
        ],
        ...[false, true].map(
          (withLogs) =>
            [
              `counts a copied result only once (client logs present: ${withLogs})`,
              async () => {
                await recoveryFixture(async (dir, args) => {
                  await savePlan(dir, savedPlan);
                  const envelope = {
                    ...found("Coastline"),
                    job_id: "job_first",
                  };
                  await save(dir, "result-single-1.json", envelope);
                  await save(dir, "result-single-2.json", envelope);
                  if (withLogs) {
                    await writeFile(
                      path.join(dir, "client-single-1.log"),
                      "Accepted job job_first;",
                    );
                    await writeFile(
                      path.join(dir, "client-single-2.log"),
                      "Accepted job job_second;",
                    );
                  }
                  const result = runRefs(...args);
                  expect(result.status).toBe(1);
                  expect(result.stderr).toMatch(/single-2: .*job_first/);
                  const run = JSON.parse(
                    await readFile(path.join(dir, "run-1.json"), "utf8"),
                  );
                  expect(run.stats.extractionJobs).toEqual({
                    completed: 1,
                    expected: 3,
                  });
                  expect(run.bundle).toBeNull();
                });
              },
            ] as const,
        ),
        [
          "recovers a three-job vote when one result file is truncated JSON",
          async () => {
            await recoveryFixture(async (dir, args) => {
              await savePlan(dir, savedPlan);
              await save(dir, "result-single-1.json", found("Coastline"));
              // A job killed while writing its result.
              await writeFile(
                path.join(dir, "result-single-2.json"),
                '{"execution_status": "completed", "result": {"data": {"A1.1": ["Coast',
              );
              await save(dir, "result-single-3.json", found("Coastline"));
              const result = runRefs(...args);
              expect(result.stderr).toContain(
                "Invalid results (not JSON): single-2",
              );
              expect(result.stderr).not.toContain("Missing results");
              expect(result.status).toBe(0);
              const run = JSON.parse(
                await readFile(path.join(dir, "run-1.json"), "utf8"),
              );
              expect(run.stats).toMatchObject({
                status: "ok",
                extractionJobs: { completed: 2, expected: 3 },
                llmCalls: 2,
              });
              expect(run.agentic.valuesPerRun).toEqual([1, 0, 1]);
              expect(
                run.bundle.values.map((v: { value: string }) => v.value),
              ).toEqual(["Coastline"]);
              expect(run.agentic.jobs[1]).toMatchObject({
                group: "single-2",
                status: "invalid",
              });
            });
          },
        ],
        [
          "recovers from the saved plan after the previous summary was interrupted",
          async () => {
            await recoveryFixture(async (dir, args) => {
              await savePlan(dir, savedPlan);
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
              expect(run.stats.extractionJobs).toEqual({
                completed: 3,
                expected: 3,
              });
            });
          },
        ],
        [
          "marks two of five recovered jobs insufficient for a majority",
          async () => {
            await recoveryFixture(async (dir, args) => {
              await savePlan(dir, {
                ...savedPlan,
                runs: 5,
                jobIds: [...savedPlan.jobIds, "single-4", "single-5"],
              });
              await save(dir, "result-single-1.json", found("Coastline"));
              await save(dir, "result-single-5.json", found("Coastline"));

              const result = runRefs(...args);
              expect(result.status).toBe(1);
              const run = JSON.parse(
                await readFile(path.join(dir, "run-1.json"), "utf8"),
              );
              expect(run).toMatchObject({
                stats: {
                  status: "failed",
                  error: "Only 2/5 extraction jobs completed; vote needs 3",
                  extractionJobs: { completed: 2, expected: 5 },
                },
                bundle: null,
              });
            });
          },
        ],
      ]),
    240_000,
  );

  it(
    "requires the planned reference pass in recovery",
    () =>
      cases([
        ...["union", "replace", "groups"].map(
          (mode) =>
            [
              `refuses to score a ${mode} recovery without its planned reference pass`,
              async () => {
                await recoveryFixture(async (dir, args) => {
                  const plan =
                    mode === "groups"
                      ? {
                          groupsMode: true,
                          runs: 1,
                          combine: "none",
                          referenceMode: "union",
                          jobIds: ["A1", "A2", "B1C1", "D1", "E1"],
                        }
                      : { ...savedPlan, referenceMode: mode };
                  await writeFile(
                    path.join(dir, "ocr", "page-001.md"),
                    `${QUOTE}\n\n## References\n\nExample Office. (2021). A coast survey.`,
                  );
                  await savePlan(dir, plan);
                  for (const id of plan.jobIds) {
                    await save(dir, `result-${id}.json`, found(null));
                  }
                  const result = runRefs(...args);
                  expect(result.status).toBe(1);
                  expect(result.stderr).toContain("references.json is missing");
                  const run = JSON.parse(
                    await readFile(path.join(dir, "run-1.json"), "utf8"),
                  );
                  expect(run).toMatchObject({
                    stats: { status: "failed" },
                    bundle: null,
                    agentic: { referencesMissing: true },
                  });
                  for (const job of run.agentic.jobs) {
                    expect(job.status).toBe("completed");
                  }
                  if (mode !== "groups") {
                    const part = JSON.parse(
                      await readFile(path.join(dir, "part-1.json"), "utf8"),
                    );
                    expect(part).toMatchObject({
                      stats: { status: "failed" },
                      bundle: null,
                    });
                  }
                });
              },
            ] as const,
        ),
        [
          "requires the saved reference pass even if the current OCR has no reference section",
          async () => {
            await recoveryFixture(async (dir, args) => {
              await savePlan(dir, { ...savedPlan, referencePass: true });
              for (const id of savedPlan.jobIds) {
                await save(dir, `result-${id}.json`, found(null));
              }
              const result = runRefs(...args);
              expect(result.status).toBe(1);
              expect(result.stderr).toContain("references.json is missing");
              expect(result.stderr).toContain("--rerun-references");
            });
          },
        ],
        [
          "reruns a missing reference pass in recovery when asked",
          async () => {
            await recoveryFixture(async (dir, args) => {
              await writeFile(
                path.join(dir, "ocr", "page-001.md"),
                `${QUOTE}

## References

Example Office. (2021). A coast survey.`,
              );
              await savePlan(dir, { ...savedPlan, referencePass: true });
              for (const id of savedPlan.jobIds) {
                await save(dir, `result-${id}.json`, found("Coastline"));
              }
              const result = runRefsWithReferenceLlm(
                ...args,
                "--rerun-references",
              );
              expect(result.status).toBe(0);
              const references = JSON.parse(
                await readFile(path.join(dir, "references.json"), "utf8"),
              );
              expect(references.references).toEqual([
                {
                  author: "Example Office",
                  title: "A coast survey",
                  year: 2021,
                },
              ]);
              const run = JSON.parse(
                await readFile(path.join(dir, "run-1.json"), "utf8"),
              );
              expect(run.stats.status).toBe("ok");
              expect(run.agentic.referencesMissing).toBe(false);
            });
          },
        ],
        [
          "keeps a saved plan without a reference pass when the input hashes match",
          async () => {
            await recoveryFixture(async (dir, args) => {
              await writeFile(
                path.join(dir, "ocr", "page-001.md"),
                `${QUOTE}\n\n## References\n\nExample Office. (2021). A coast survey.`,
              );
              await savePlan(dir, { ...savedPlan, referencePass: false });
              for (const id of savedPlan.jobIds) {
                await save(dir, `result-${id}.json`, found("Coastline"));
              }
              const result = runRefs(...args);
              expect(result.status).toBe(0);
              expect(result.stderr).toBe("");
              const run = JSON.parse(
                await readFile(path.join(dir, "run-1.json"), "utf8"),
              );
              expect(run.agentic.referencesMissing).toBe(false);
            });
          },
        ],
      ]),
    210_000,
  );

  it(
    "reuses the saved plan and refuses unverified inputs",
    () =>
      cases([
        [
          "reuses saved union and replace modes even when all result files exist",
          async () => {
            await recoveryFixture(async (dir, args) => {
              await savePlan(dir, {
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
          },
        ],
        [
          "uses the previous harness plan for legacy folders and asks for flags if absent",
          async () => {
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
                  inputs: await originalInputs(dir),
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
          },
        ],
        [
          "uses explicit original settings when legacy recovery guessed the job count",
          async () => {
            await recoveryFixture(async (dir, args) => {
              for (const id of savedPlan.jobIds)
                await save(dir, `result-${id}.json`, found("Coastline"));
              await save(dir, "run-1.json", {
                agentic: {
                  mode: "single",
                  plan: { runs: 2, combine: "union" },
                  referenceMode: "union",
                  recovered: true,
                  inputs: await originalInputs(dir),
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
              expect(plan).toEqual({
                ...savedPlan,
                referencePass: false,
                inputs: await originalInputs(dir),
              });
              const run = JSON.parse(
                await readFile(path.join(dir, "run-1.json"), "utf8"),
              );
              expect(run.stats.extractionJobs).toEqual({
                completed: 3,
                expected: 3,
              });
            });
          },
        ],
        ...["report.pdf", path.join("ocr", "page-001.md")].map(
          (file) =>
            [
              `refuses changed input bytes at ${file} before replacing any saved results`,
              async () => {
                await recoveryFixture(async (dir, args) => {
                  await savePlan(dir, savedPlan);
                  await save(dir, "result-single-1.json", found("Coastline"));
                  await writeFile(
                    path.join(dir, "run-1.json"),
                    '{"original":true}',
                  );
                  await writeFile(
                    path.join(dir, file),
                    "other content with the same name",
                  );
                  const result = runRefs(...args);
                  expect(result.status).toBe(1);
                  expect(result.stderr).toMatch(/input fingerprint mismatch/i);
                  expect(
                    await readFile(path.join(dir, "run-1.json"), "utf8"),
                  ).toBe('{"original":true}');
                  expect(await readdir(dir)).not.toContain("inputs");
                });
              },
            ] as const,
        ),
        [
          "does not bless a legacy folder from names and CLI settings alone",
          async () => {
            await recoveryFixture(async (dir, args) => {
              await save(dir, "run-plan.json", savedPlan);
              await save(dir, "result-single-1.json", found("Coastline"));
              const result = runRefs(...args);
              expect(result.status).toBe(1);
              expect(result.stderr).toMatch(/no verified input fingerprints/i);
              expect(await readdir(dir)).not.toContain("run-1.json");
            });
          },
        ],
      ]),
    270_000,
  );
});

describe("run-agentic CLI", () => {
  it("writes fresh inputs from the selected pipeline before starting the client", async () => {
    await recoveryFixture(async (dir, args) => {
      const city = path.basename(dir);
      const pdf = path.join(dir, "report.pdf");
      const prompts = path.join(dir, "extractor", "prompts");
      const python = path.join(dir, ".venv", "Scripts");
      const reports = path.resolve("reports", "crva-eval", city);
      await mkdir(prompts, { recursive: true });
      await mkdir(python, { recursive: true });
      await writeFile(pdf, "");
      // Exists for preflight but cannot start a client or trigger a model call.
      await writeFile(path.join(python, "python.exe"), "");
      await writeFile(path.join(prompts, "user.md"), "Current pipeline prompt");
      try {
        runAgentic(
          "--city",
          city,
          "--pdf",
          pdf,
          "--ocr",
          args[5],
          "--ocr-mode",
          "off",
          "--pipeline-dir",
          dir,
        );
        const parent = path.join(reports, "agentic-extraction-ocr-off");
        const runs = await readdir(parent).catch(() => []);
        expect(runs).toHaveLength(1);
        const inputs = path.join(parent, runs[0], "inputs");
        const prompt = await readFile(
          path.join(inputs, "crva-user-prompt.md"),
          "utf8",
        );
        expect(prompt.startsWith("Current pipeline prompt")).toBe(true);
        expect(prompt).toContain("<field_guide>");
        const schema = JSON.parse(
          await readFile(path.join(inputs, "crva-v0.schema.json"), "utf8"),
        );
        expect(schema.required).toContain("A1.1");
      } finally {
        await rm(reports, { recursive: true, force: true });
      }
    });
  }, 45_000);
});
