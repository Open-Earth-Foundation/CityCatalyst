import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, it } from "@jest/globals";
import Excel from "exceljs";

const SOURCE = {
  file: "report.pdf",
  page: 1,
  quote: "The report covers the coast.",
};

it.each([true, false])(
  "score-run exits nonzero only when values remain unjudged (candidates: %s)",
  async (candidates) => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "crva-score-run-"));
    try {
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
            reason: "The same area.",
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
            message: { content: JSON.stringify(judgeReply) },
          },
        ],
      };
      // Preload the offline transport for both OpenAI module entry points.
      const stubFetch = `
        import { createRequire } from "node:module";
        import { pathToFileURL } from "node:url";
        globalThis.fetch = async () => Response.json(${JSON.stringify(modelReply)});
        const require = createRequire(process.cwd() + "/package.json");
        require("openai/shims/web");
        const webShim = require.resolve("openai/shims/web");
        await import(pathToFileURL(webShim.replace(/\\.js$/, ".mjs")).href);
      `;
      const result = spawnSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "--import",
          `data:text/javascript,${encodeURIComponent(stubFetch)}`,
          "scripts/crva-eval/score-run.ts",
          "--gold",
          goldPath,
          "--run",
          runPath,
          "--city",
          "test",
        ],
        {
          encoding: "utf8",
          timeout: 30_000,
          env: {
            ...process.env,
            JUDGE_MODEL: "fixture-judge",
            LLM_PROVIDER: "openai",
            LLM_CONFIG_PATH: path.resolve("llm_config.yaml"),
            LLM_BASE_URL: "http://127.0.0.1:1/v1",
            OPENAI_API_KEY: "stub-for-offline-tests",
          },
        },
      );
      if (result.error || !result.stdout.includes("Wrote ")) {
        throw new Error(
          `Score command did not write results. ${String(result.error ?? result.status)}\n${result.stderr}`,
        );
      }
      const scoreDir = path.join(dir, "score-run-1");
      const rows = JSON.parse(
        await readFile(path.join(scoreDir, "scored.json"), "utf8"),
      );
      expect(result.status).toBe(candidates ? 1 : 0);
      if (candidates) {
        const logs = (
          await readFile(path.join(scoreDir, "judge.jsonl"), "utf8")
        )
          .trim()
          .split("\n");
        expect(
          logs.map((line) => {
            const { ok, error } = JSON.parse(line);
            return { ok, error };
          }),
        ).toEqual(
          Array(2).fill({
            ok: false,
            error: "Judge returned an incomplete set of judgments",
          }),
        );
        expect(result.stderr).toContain("Fields not judged: A1.1");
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
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
  45_000,
);
