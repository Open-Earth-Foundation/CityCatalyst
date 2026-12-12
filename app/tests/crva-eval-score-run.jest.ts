import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, it } from "@jest/globals";
import Excel from "exceljs";
import {
  OFFLINE_OPENAI_ENV,
  openAiFetchStub,
  runTsx,
  withTempDir,
} from "./helpers/crva-cli";

const SOURCE = {
  file: "report.pdf",
  page: 1,
  quote: "The report covers the coast.",
};

const REASON = "The value names the same coast as the answer key.";
const PROVIDER_ERROR = "Provider error with private prompt content";

// Each case spawns score-run through tsx (one or two times), which takes
// several seconds, hence the long timeout.
it("refuses to judge a failed legacy run that saved a partial bundle", async () => {
  await withTempDir("crva-failed-score-", async (dir) => {
    const runPath = path.join(dir, "run-1.json");
    await writeFile(
      runPath,
      JSON.stringify({
        stats: { status: "failed", error: "extraction failed" },
        bundle: {
          file: SOURCE.file,
          pageCount: 1,
          figures: [],
          values: [],
        },
      }),
    );
    const result = runTsx(
      "scripts/crva-eval/score-run.ts",
      [
        "--gold",
        path.join(dir, "unused.xlsx"),
        "--run",
        runPath,
        "--city",
        "fixture",
      ],
      { timeout: 10_000, env: { JUDGE_MODEL: "fixture-judge" } },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("extraction failed); nothing scored");
  });
}, 285_000);

for (const [label, body] of (
  [
    "complete",
    "incomplete",
    "omission",
    "provider error",
    "interrupted log",
    "invalid verdict",
  ] as const
).map(
  (scenario) =>
    [
      `score-run reports the ${scenario} case without putting requests or provider errors in its cache`,
      async () => {
        const candidates = scenario !== "omission";
        const complete =
          scenario === "complete" || scenario === "interrupted log";
        await withTempDir("crva-score-run-", async (dir) => {
          const answerKey = new Excel.Workbook();
          answerKey.addWorksheet("Header").addRows([
            ["PDF file name", "report.pdf"],
            ["PDF pages", 1],
          ]);
          answerKey.addWorksheet("Gold").addRows([
            [
              "field_id",
              "item_key",
              "gold value",
              "page",
              "evidence",
              "status",
              "notes",
            ],
            ["A1.1", "-", "The coast", 1, SOURCE.quote, "FOUND", ""],
          ]);
          answerKey.addWorksheet("Traps");
          const goldPath = path.join(dir, "key.xlsx");
          await answerKey.xlsx.writeFile(goldPath);
          const runPath = path.join(dir, "run-1.json");
          await writeFile(
            runPath,
            JSON.stringify({
              stats: { status: "ok", droppedByReason: {} },
              bundle: {
                file: SOURCE.file,
                pageCount: 1,
                extractionModel: "fixture",
                figures: [],
                values: candidates
                  ? ["The coast", "The city"].map((value) => ({
                      fieldId: "A1.1",
                      value,
                      source: SOURCE,
                      origin: "ai_draft",
                      confirmed: false,
                    }))
                  : [],
              },
            }),
          );
          const judgeReply = {
            judgments: [
              {
                valueIndex: 0,
                itemKey: "-",
                verdict: "Correct",
                modelStatus: "FOUND",
                reason: REASON,
                uncertain: false,
                goldGap: false,
                misattributedTo: null,
                partialReason: null,
                cause: null,
              },
            ],
          };
          const modelReply = {
            choices: [
              {
                finish_reason: "stop",
                message: {
                  content: JSON.stringify({
                    judgments:
                      complete || scenario === "invalid verdict"
                        ? [
                            ...judgeReply.judgments,
                            {
                              ...judgeReply.judgments[0],
                              valueIndex: 1,
                              ...(scenario === "invalid verdict"
                                ? {
                                    itemKey: null,
                                    modelStatus: "NOT_FOUND",
                                  }
                                : {}),
                            },
                          ]
                        : judgeReply.judgments,
                  }),
                },
              },
            ],
          };
          // Preload the offline transport for both OpenAI module entry points.
          const stubFetch = openAiFetchStub(
            scenario === "provider error"
              ? `Response.json({ error: { message: ${JSON.stringify(PROVIDER_ERROR)} } }, { status: 400 })`
              : `Response.json(${JSON.stringify(modelReply)})`,
          );
          const score = () =>
            runTsx(
              "scripts/crva-eval/score-run.ts",
              ["--gold", goldPath, "--run", runPath, "--city", "test"],
              {
                preload: stubFetch,
                env: {
                  JUDGE_MODEL: "fixture-judge",
                  ...OFFLINE_OPENAI_ENV,
                },
              },
            );
          const scoreDir = path.join(dir, "score-run-1");
          const logPath = path.join(scoreDir, "judge.jsonl");
          const prior = {
            fieldId: "A1.1",
            model: "fixture-judge",
            attempt: 1,
            ok: false,
            error: "interrupted request",
          };
          if (scenario === "interrupted log") {
            await mkdir(scoreDir);
            await writeFile(
              logPath,
              `${JSON.stringify(prior)}\n{"fieldId":"A1.1",`,
            );
          }
          const result = score();
          if (result.error || !result.stdout.includes("Wrote ")) {
            throw new Error(
              `Score command did not write results. ${String(result.error ?? result.status)}\n${result.stderr}`,
            );
          }
          const rows = JSON.parse(
            await readFile(path.join(scoreDir, "scored.json"), "utf8"),
          );
          expect(result.status).toBe(candidates && !complete ? 1 : 0);
          if (candidates) {
            const logs = (await readFile(logPath, "utf8")).trim().split("\n");
            if (scenario === "interrupted log") {
              expect(JSON.parse(logs.shift()!)).toEqual(prior);
            }
            expect(
              logs.map((line) => {
                const { ok, error } = JSON.parse(line);
                return { ok, error };
              }),
            ).toEqual(
              complete
                ? [{ ok: true, error: undefined }]
                : Array(2).fill({
                    ok: false,
                    error:
                      scenario === "provider error"
                        ? "Judge request failed"
                        : "Judge returned an incomplete set of judgments",
                  }),
            );
            for (const line of logs) {
              expect(JSON.parse(line).inputSha256).toMatch(/^[a-f0-9]{64}$/);
              expect(JSON.parse(line)).not.toHaveProperty("request");
              expect(JSON.parse(line)).not.toHaveProperty("response");
              expect(line).not.toContain(SOURCE.quote);
              // The judge's reason is kept so a rescore from the cache keeps it.
              expect(line.includes(REASON)).toBe(complete);
              expect(line).not.toContain(PROVIDER_ERROR);
            }
            if (!complete)
              expect(result.stderr).toContain("Fields not judged: A1.1");
            expect(result.stderr).not.toContain(PROVIDER_ERROR);
            if (scenario === "provider error") {
              expect(
                rows.some(
                  ({ modelValue, verdict }) =>
                    modelValue === "The coast" && verdict === "Correct",
                ),
              ).toBe(false);
              return;
            }
            expect(JSON.stringify(rows)).toContain(REASON);
            if (complete) {
              // A second run reuses the cached verdicts and makes no judge call.
              const before = await readFile(logPath, "utf8");
              expect(score().status).toBe(0);
              expect(await readFile(logPath, "utf8")).toBe(before);
              const again = JSON.parse(
                await readFile(path.join(scoreDir, "scored.json"), "utf8"),
              );
              expect(again).toEqual(rows);
              return;
            }
            expect(rows).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  modelValue: "The coast",
                  verdict: "Correct",
                }),
                expect.objectContaining({
                  modelValue: "The city",
                  notes: "not judged",
                  verdict: null,
                }),
              ]),
            );
          } else {
            expect(rows).toHaveLength(1);
            expect(rows[0].verdict).toBe("Omission");
          }
        });
      },
    ] as const,
))
  it(label, body, 285_000);
