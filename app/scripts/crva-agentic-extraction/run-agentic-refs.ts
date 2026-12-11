/**
 * Runs the pdf-extraction pipeline plus our reference pass for A1.2a (references.ts) and saves
 * one harness run folder that scripts/crva-eval/score-run.ts scores unchanged.
 * Paid: OpenAI (the agent job(s) and the reference mapping). Never resubmits a job.
 *
 * Default (vote 2/3, 2026-11-20): three single jobs in parallel, each converted on
 * its own, then combined by combine.ts vote 2 of 3 (part-<k>.json keeps each run).
 * --runs 1 runs one job (waves 2.5-2.7); --combine union (2 or 3 runs) is for
 * experiments. Each single job uses the full 12-field schema and prompt from
 * inputs.ts, unchanged from wave 1.5. A1.2a: the reference pass plus the job's own
 * A1.2a items no reference item covers (--reference-mode union, wave 2.6), or the
 * reference pass only (replace, wave 2.5). The C1 split rules (inputs.ts
 * PromptOptions.c1Split) are on by default; --no-c1-split gives the wave 2.6 prompt.
 * Prompt v1 (CC-1290, PromptOptions.v1Rules) is on by default: its do's, don'ts and
 * examples, the answer style without table and figure numbers, and the wider capacity
 * fields. --no-v1-rules gives the prompt without any of it; --groups prompts never have it.
 * --groups (wave 2): five jobs, one per field group (groups.ts), in parallel; the
 * A1 job keeps A1.2a for non-reference sources, and E1 adds risk table rows.
 *
 *   npx tsx scripts/crva-agentic-extraction/run-agentic-refs.ts --city <slug> --pdf <report.pdf> \
 *     --ocr reports/crva-eval/<city>/ocr --pipeline-dir <path to pdf-extraction> \
 *     [--runs 1-5] [--combine vote|union] [--groups]
 *     [--reference-mode union|replace] [--no-c1-split] [--no-v1-rules] [--base-url http://127.0.0.1:8080] [--reference-model gpt-5.6-luna]
 *
 * Recovery, no new jobs: --results-dir <run folder> converts the result-<job>.json
 * files there again, using its run-plan.json and references.json. If the reference
 * pass failed and left no references.json, add --rerun-references to run it again
 * (paid, reference model only).
 *
 * Needs the pdf-extraction service running with gpt-6.1-sol and medium effort (OCR off), and
 * OPENAI_API_KEY in app/.env for the reference mapping (LLM_BASE_URL="").
 * Output: app/reports/crva-eval/<city>/agentic-extraction-refs/<timestamp>/ (agentic-extraction-groups/ with
 * --groups) with inputs/<job>.schema.json and .md, client-<job>.log,
 * result-<job>.json, references.json, run-1.json and runs.md. Job IDs are printed;
 * delete the jobs with DELETE /v1/extractions/<id> once their usage is saved.
 */
import { createHash } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import env from "@next/env";
import { z } from "zod";
import {
  createLLMClient,
  loadLLMConfig,
  type LLMClient,
} from "@/modules/shared/llm";
import { readOcrCache, type OcrCache } from "../crva-eval/ocr-cache";
import { judgeClientConfig } from "../crva-eval/judge";
import {
  APP_DIR,
  runsTableMarkdown,
  type RunStats,
} from "../crva-eval/run-adapter";
import { redactSecrets } from "../crva-agent/run-stats";
import {
  assembleAgenticBundle,
  mergeEnvelopes,
  mergeGroupResults,
  agenticRunStats,
  unionReferenceItems,
  withReferenceItems,
} from "./convert";
import { CRVA_GROUPS, groupJsonSchema, groupUserPrompt } from "./groups";
import { combineRuns } from "./combine";
import { crvaJsonSchema, crvaUserPrompt } from "./inputs";

const SINGLE = "single";
import {
  REFERENCE_ANSWER_SCHEMA,
  captionSources,
  findReferenceEntries,
  mapReferences,
  referenceItems,
  referencePrompt,
  type MappedReference,
  type ReferenceEntry,
} from "./references";
import {
  MODEL,
  checkService,
  clientArgs,
  failureNote,
  ocrMismatch,
  parseJobId,
  runClient,
} from "./run-agentic";

function argValue(flag: string, fallback?: string): string {
  const i = process.argv.indexOf(flag);
  const value = i >= 0 ? process.argv[i + 1] : fallback;
  if (!value) throw new Error(`Missing ${flag}`);
  return value;
}

export interface RunPlan {
  runs: number;
  combine: "none" | "vote" | "union";
}

const ReferenceMode = z.enum(["union", "replace"]);
const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
const RunInputs = z.object({ pdfSha256: sha256, ocrSha256: sha256 });
const RunPlanSchema = z.object({
  runs: z.number().int().min(1).max(5),
  combine: z.enum(["none", "vote", "union"]),
});
const SavedRunPlan = RunPlanSchema.extend({
  groupsMode: z.boolean(),
  referenceMode: ReferenceMode,
  referencePass: z.boolean().optional(),
  jobIds: z.array(z.string()),
  inputs: RunInputs.optional(),
}).refine(
  (plan) =>
    (!plan.groupsMode || plan.runs === 1) &&
    (plan.runs === 1) === (plan.combine === "none") &&
    (plan.combine !== "vote" || plan.runs >= 3) &&
    JSON.stringify(plan.jobIds) ===
      JSON.stringify(expectedJobs(plan, plan.groupsMode)),
  "Invalid job IDs or combination rule",
);

function expectedJobs(plan: RunPlan, groupsMode: boolean): string[] {
  if (groupsMode) return CRVA_GROUPS.map((g) => g.id);
  if (plan.runs === 1) return [SINGLE];
  return Array.from({ length: plan.runs }, (_, k) => `${SINGLE}-${k + 1}`);
}

async function readJsonIfPresent(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

async function fingerprintInputs(
  pdf: string,
  ocr: OcrCache,
): Promise<z.infer<typeof RunInputs>> {
  const pdfHash = createHash("sha256");
  for await (const chunk of createReadStream(pdf)) pdfHash.update(chunk);
  const { file, pageCount, ocrModel, figures, partRanges, pages } = ocr;
  return {
    pdfSha256: pdfHash.digest("hex"),
    ocrSha256: createHash("sha256")
      .update(
        JSON.stringify({
          file,
          pageCount,
          ocrModel,
          figures,
          partRanges,
          pages: [...pages],
        }),
      )
      .digest("hex"),
  };
}

/**
 * How many pipeline jobs to run per report and how to combine them. Default since
 * 2026-11-20: 3 runs, vote 2 of 3. --runs 1 gives one uncombined run (waves up to
 * 2.7); --combine union (2 or 3 runs) is for experiments. Group mode runs once.
 */
export function runPlan(argv: string[]): RunPlan {
  const value = (flag: string) => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const groups = argv.includes("--groups");
  const runsText = value("--runs");
  const combineText = value("--combine");
  if (groups) {
    if (runsText || combineText)
      throw new Error(
        "--groups runs one job per group; drop --runs and --combine",
      );
    return { runs: 1, combine: "none" };
  }
  const runs = Number(runsText ?? "3");
  if (!Number.isInteger(runs) || runs < 1 || runs > 5)
    throw new Error("--runs must be an integer from 1 to 5");
  if (runs === 1) {
    if (combineText)
      throw new Error("--runs 1 has nothing to combine; drop --combine");
    return { runs, combine: "none" };
  }
  const combine = combineText ?? "vote";
  if (combine !== "vote" && combine !== "union")
    throw new Error("--combine must be vote or union");
  if (combine === "vote" && runs < 3)
    throw new Error(
      "vote needs at least 3 runs (2 of 3); use --combine union for 2",
    );
  return { runs, combine };
}

interface SavedReferences {
  model: string;
  entries: ReferenceEntry[];
  references: MappedReference[];
  stats: { batches: number; retries: number; fallbacks: number };
  usage: { promptTokens: number; completionTokens: number };
}

async function referencePass(
  client: LLMClient,
  entries: ReferenceEntry[],
  model: string,
): Promise<SavedReferences> {
  const usage = { promptTokens: 0, completionTokens: 0 };
  const { references, stats } = await mapReferences(entries, async (batch) => {
    const result = await client.complete({
      use: "crva_extraction",
      messages: [{ role: "user", content: referencePrompt(batch) }],
      jsonSchema: { name: "references", schema: REFERENCE_ANSWER_SCHEMA },
    });
    usage.promptTokens += result.usage?.promptTokens ?? 0;
    usage.completionTokens += result.usage?.completionTokens ?? 0;
    return JSON.parse(result.content);
  });
  return { model, entries, references, stats, usage };
}

async function main() {
  const requestedReferenceMode = ReferenceMode.safeParse(
    argValue("--reference-mode", "union"),
  );
  if (!requestedReferenceMode.success)
    throw new Error("--reference-mode must be union or replace");
  env.loadEnvConfig(APP_DIR);
  const city = argValue("--city");
  const pdf = path.resolve(argValue("--pdf"));
  const ocr = await readOcrCache(argValue("--ocr"));
  const mismatch = ocrMismatch(pdf, ocr);
  if (mismatch) throw new Error(mismatch);
  const resultsDir = process.argv.includes("--results-dir")
    ? path.resolve(argValue("--results-dir"))
    : null;
  const saved = resultsDir
    ? await readJsonIfPresent(path.join(resultsDir, "run-plan.json"))
    : undefined;
  const previous = (
    resultsDir
      ? await readJsonIfPresent(path.join(resultsDir, "run-1.json")).catch(
          (error: unknown) => {
            if (!(error instanceof SyntaxError)) throw error;
            console.warn(
              "Ignoring invalid run-1.json from the previous conversion.",
            );
            return undefined;
          },
        )
      : undefined
  ) as
    | {
        stats?: { minutes?: number };
        agentic?: {
          mode?: "groups" | typeof SINGLE;
          plan?: RunPlan;
          referenceMode?: z.infer<typeof ReferenceMode> | null;
          recovered?: boolean;
          fingerprint?: string | null;
          references?: unknown;
          referencesMissing?: boolean;
          inputs?: unknown;
        };
      }
    | undefined;
  // Older recovery guessed from the files it found, so only trust fresh summaries.
  const legacy = previous?.agentic?.recovered ? undefined : previous?.agentic;
  const specifiedGroups = process.argv.includes("--groups");
  const hasFlag = (flag: string) => process.argv.includes(flag);
  let settings: z.infer<typeof SavedRunPlan>;
  if (saved !== undefined) {
    settings = SavedRunPlan.parse(saved);
  } else if (
    legacy?.plan &&
    (legacy.mode === SINGLE || legacy.mode === "groups")
  ) {
    const groupsMode = legacy.mode === "groups";
    const plan = RunPlanSchema.parse(legacy.plan);
    settings = SavedRunPlan.parse({
      ...plan,
      groupsMode,
      referenceMode: groupsMode ? "union" : legacy.referenceMode,
      jobIds: expectedJobs(plan, groupsMode),
    });
  } else {
    if (
      resultsDir &&
      !specifiedGroups &&
      (!hasFlag("--runs") ||
        (argValue("--runs") !== "1" && !hasFlag("--combine")) ||
        !hasFlag("--reference-mode"))
    ) {
      throw new Error(
        "No saved run plan. Supply the original --runs, --combine (for multiple runs) and --reference-mode, or --groups.",
      );
    }
    const plan = runPlan(process.argv);
    settings = {
      ...plan,
      groupsMode: specifiedGroups,
      referenceMode: requestedReferenceMode.data,
      jobIds: expectedJobs(plan, specifiedGroups),
    };
  }
  const { runs, combine, groupsMode, referenceMode, jobIds } = settings;
  const plan: RunPlan = { runs, combine };
  const entries = findReferenceEntries(ocr.pages);
  const options = { referencePass: entries.length > 0 };
  const referencesExpected =
    settings.referencePass ??
    (options.referencePass ||
      previous?.agentic?.referencesMissing === true ||
      previous?.agentic?.references != null);
  if (resultsDir && (saved !== undefined || legacy?.plan)) {
    for (const [flag, value] of [
      ["--runs", String(runs)],
      ["--combine", combine],
      ["--reference-mode", referenceMode],
    ]) {
      if (
        hasFlag(flag) &&
        argValue(flag) !== value &&
        !(groupsMode && flag === "--reference-mode")
      )
        throw new Error(`${flag} conflicts with saved run plan`);
    }
    if (specifiedGroups && !groupsMode)
      throw new Error("--groups conflicts with saved run plan");
  }
  const original =
    settings.inputs ?? RunInputs.safeParse(previous?.agentic?.inputs).data;
  if (resultsDir && !original) {
    throw new Error(
      "No verified input fingerprints in run-plan.json or run-1.json. Restore an original artifact with the PDF and OCR fingerprints before recovering.",
    );
  }
  const inputs = await fingerprintInputs(pdf, ocr);
  if (
    original?.pdfSha256 !== undefined &&
    original.pdfSha256 !== inputs.pdfSha256
  )
    throw new Error(
      "PDF input fingerprint mismatch. Supply the original PDF before recovering.",
    );
  if (
    original?.ocrSha256 !== undefined &&
    original.ocrSha256 !== inputs.ocrSha256
  )
    throw new Error(
      "OCR input fingerprint mismatch. Supply the original OCR cache before recovering.",
    );
  const outDir =
    resultsDir ??
    path.join(
      APP_DIR,
      "reports",
      "crva-eval",
      city,
      groupsMode ? "agentic-extraction-groups" : "agentic-extraction-refs",
      new Date().toISOString().replace(/[:.]/g, "-"),
    );
  await mkdir(path.join(outDir, "inputs"), { recursive: true });
  if (saved === undefined) {
    await writeFile(
      path.join(outDir, "run-plan.json"),
      JSON.stringify(
        { ...settings, referencePass: referencesExpected, inputs },
        null,
        2,
      ),
      { flag: "wx" },
    );
  }

  const jobs: {
    group: string;
    jobId: string | null;
    exitCode: number | null;
  }[] = [];
  let minutes = Number(argValue("--minutes", "0"));
  let config: Awaited<ReturnType<typeof checkService>> | null = null;
  let references: SavedReferences | null = null;
  let referenceError: string | undefined;
  const referencesPath = path.join(outDir, "references.json");
  const referenceModel = argValue("--reference-model", "gpt-5.6-luna");
  // Saved as soon as it is done, so a crash during the jobs keeps the paid pass.
  const runReferencePass = (client: LLMClient) =>
    referencePass(client, entries, referenceModel)
      .then(async (saved) => {
        await writeFile(referencesPath, JSON.stringify(saved, null, 2));
        return saved;
      })
      .catch((error: unknown) => {
        // Keep collecting job results even if the independent pass fails first.
        referenceError = redactSecrets(
          `Reference pass failed: ${String(error)}`,
        );
        return null;
      });

  if (!resultsDir) {
    const pipelineDir = path.resolve(argValue("--pipeline-dir"));
    const baseUrl = argValue("--base-url", "http://127.0.0.1:8080");
    const python = path.join(pipelineDir, ".venv", "Scripts", "python.exe");
    for (const file of [pdf, python]) {
      if (!existsSync(file)) throw new Error(`Not found: ${file}`);
    }
    config = await checkService(baseUrl, false);
    const defaultPrompt = await readFile(
      path.join(pipelineDir, "extractor", "prompts", "user.md"),
      "utf8",
    );
    const started = Date.now();
    const referenceClient = options.referencePass
      ? createLLMClient(judgeClientConfig(loadLLMConfig(), referenceModel))
      : null;
    const referenceRun = referenceClient
      ? runReferencePass(referenceClient)
      : Promise.resolve(null);
    // allSettled: one client that fails to start must not lose the others' job IDs.
    const settled = await Promise.allSettled(
      jobIds.map(async (id) => {
        const group = { id };
        const spec = groupsMode ? CRVA_GROUPS.find((g) => g.id === id)! : null;
        const schema = path.join(outDir, "inputs", `${id}.schema.json`);
        const userPrompt = path.join(outDir, "inputs", `${id}.md`);
        await writeFile(
          schema,
          JSON.stringify(
            spec ? groupJsonSchema(spec, options) : crvaJsonSchema(),
            null,
            2,
          ),
        );
        await writeFile(
          userPrompt,
          spec
            ? groupUserPrompt(defaultPrompt, spec, options)
            : crvaUserPrompt(defaultPrompt, {
                c1Split: !process.argv.includes("--no-c1-split"),
                v1Rules: !process.argv.includes("--no-v1-rules"),
              }),
        );
        const logPath = path.join(outDir, `client-${group.id}.log`);
        const exitCode = await runClient({
          python,
          args: clientArgs({
            pipelineDir,
            city,
            pdf,
            schema,
            userPrompt,
            ocrOn: false,
            output: path.join(outDir, `result-${group.id}.json`),
            baseUrl,
          }),
          cwd: pipelineDir,
          logPath,
        });
        const jobId = parseJobId(await readFile(logPath, "utf8"));
        jobs.push({ group: group.id, jobId, exitCode });
        if (exitCode !== 0) {
          console.error(
            `${group.id}: client exited with ${exitCode}. ${failureNote(jobId)}`,
          );
        }
      }),
    );
    for (const [i, outcome] of settled.entries()) {
      if (outcome.status === "rejected") {
        const group = jobIds[i];
        jobs.push({ group, jobId: null, exitCode: null });
        console.error(
          `${group}: client did not run: ${String(outcome.reason)}`,
        );
      }
    }
    references = await referenceRun;
    minutes = Math.round(((Date.now() - started) / 60_000) * 10) / 10;
  } else {
    // Recovery keeps what the first conversion knew: job IDs (from the client
    // logs), wall time and the service fingerprint.
    for (const group of jobIds) {
      const log = path.join(outDir, `client-${group}.log`);
      const jobId = existsSync(log)
        ? parseJobId(await readFile(log, "utf8"))
        : null;
      jobs.push({ group, jobId, exitCode: null });
    }
    if (!hasFlag("--minutes")) minutes = previous?.stats?.minutes ?? 0;
    if (settings.referencePass !== false) {
      try {
        references =
          ((await readJsonIfPresent(referencesPath)) as
            SavedReferences | undefined) ?? null;
      } catch (error) {
        referenceError = redactSecrets(
          `Could not read references.json: ${String(error)}`,
        );
      }
      // The only paid call recovery can make, and only on request: without
      // it a failed pass would leave completed jobs with no way to convert them.
      if (
        references === null &&
        !referenceError &&
        options.referencePass &&
        hasFlag("--rerun-references")
      ) {
        references = await runReferencePass(
          createLLMClient(judgeClientConfig(loadLLMConfig(), referenceModel)),
        );
      }
    }
  }
  if (referencesExpected && references === null && !referenceError) {
    referenceError =
      "references.json is missing: restore the reference pass output, or pass --rerun-references to run the reference pass again (paid), and retry recovery.";
  }
  if (referenceError) console.error(referenceError);
  const withReferenceStatus = (stats: RunStats): RunStats =>
    referenceError
      ? { ...stats, status: "failed", error: referenceError }
      : stats;

  const loaded = await Promise.all(
    jobIds.map(async (group) => {
      // A job killed while writing leaves truncated JSON: that job did not
      // complete, but the others can still be combined.
      let invalid = false;
      const envelope = await readJsonIfPresent(
        path.join(outDir, `result-${group}.json`),
      ).catch((error: unknown) => {
        if (!(error instanceof SyntaxError)) throw error;
        invalid = true;
        return null;
      });
      return {
        group,
        missing: envelope === undefined,
        invalid,
        envelope: envelope ?? {
          result: null,
          execution_status: envelope === undefined ? "missing" : "invalid",
        },
      };
    }),
  );
  const missing = loaded.filter((job) => job.missing).map((job) => job.group);
  if (missing.length) console.warn(`Missing results: ${missing.join(", ")}`);
  const invalid = loaded.filter((job) => job.invalid).map((job) => job.group);
  if (invalid.length)
    console.warn(`Invalid results (not JSON): ${invalid.join(", ")}`);
  const loggedIds = new Map(jobs.map(({ group, jobId }) => [group, jobId]));
  const loggedGroups = new Map(jobs.map(({ group, jobId }) => [jobId, group]));
  const acceptedIds = new Set<string>();
  const acceptedJobIds = new Map<string, string>();
  for (const job of loaded) {
    const jobId = (job.envelope as { job_id?: unknown }).job_id;
    if (typeof jobId !== "string" || !jobId) continue;
    const expectedId = loggedIds.get(job.group);
    const otherGroup = loggedGroups.get(jobId);
    const problem =
      expectedId && expectedId !== jobId
        ? `expected ${expectedId}`
        : otherGroup && otherGroup !== job.group
          ? `belongs to ${otherGroup}`
          : acceptedIds.has(jobId)
            ? "already used by another result"
            : null;
    if (problem) {
      console.warn(`${job.group}: ignoring result for ${jobId} (${problem})`);
      job.envelope = { result: null, execution_status: "wrong_job" };
      job.invalid = true;
    } else {
      acceptedIds.add(jobId);
      acceptedJobIds.set(job.group, jobId);
    }
  }
  const fromReferences = references
    ? referenceItems(
        references.entries,
        references.references,
        captionSources(ocr.pages),
      )
    : null;
  // Groups: the A1 job already left the reference list out. Single job: union
  // (wave 2.6, default) keeps the job's A1.2a items no reference item covers;
  // replace (wave 2.5) drops them.

  /** One converted run from some of the loaded jobs (all groups, or one single job). */
  const convert = (subset: typeof loaded) => {
    const merged = mergeGroupResults(
      subset.map(({ group, envelope }) => ({
        groupId: group,
        result: (envelope as { result?: unknown } | null)?.result ?? null,
      })),
    );
    const items = groupsMode
      ? [...merged.items, ...(fromReferences ?? [])]
      : referenceMode === "union"
        ? unionReferenceItems(merged.items, fromReferences)
        : withReferenceItems(merged.items, fromReferences);
    const bundle = assembleAgenticBundle({
      file: ocr.file,
      items,
      badPointers: merged.badPointers,
      ocr,
      extractionModel: MODEL,
    });
    const envelope = mergeEnvelopes(subset.map((l) => l.envelope));
    const stats = agenticRunStats({
      run: 1,
      envelope,
      bundle,
      minutes,
      ocr,
      ocrOn: false,
    });
    // Missing, unparseable, or mismatched files provide no usage for this slot.
    const missingCount = subset.filter(
      (job) => job.missing || job.invalid,
    ).length;
    stats.llmCalls -= missingCount;
    if (stats.modelTurns !== undefined) stats.modelTurns -= missingCount;
    return { merged, bundle, stats };
  };

  const parts =
    plan.combine === "none"
      ? [convert(loaded)]
      : loaded.map((l) => convert([l]));
  for (const [k, part] of parts.entries()) {
    if (parts.length === 1) break;
    const { group } = loaded[k];
    const stats = withReferenceStatus({ ...part.stats, run: k + 1 });
    await writeFile(
      path.join(outDir, `part-${k + 1}.json`),
      JSON.stringify(
        {
          stats,
          warnings: [],
          bundle: stats.status === "ok" ? part.bundle : null,
          agentic: {
            jobId: acceptedJobIds.get(group) ?? loggedIds.get(group) ?? null,
            inputs,
          },
        },
        null,
        2,
      ),
    );
  }
  const combined =
    plan.combine === "none"
      ? null
      : combineRuns({
          bundles: parts.map((p) => p.bundle),
          stats: parts.map((p) => p.stats),
          mode: plan.combine,
        });
  const bundle = combined?.bundle ?? parts[0].bundle;
  const jobStats = combined?.stats ?? parts[0].stats;
  const envelope = mergeEnvelopes(loaded.map((l) => l.envelope));
  const merged = {
    ambiguousItems: parts.reduce((t, p) => t + p.merged.ambiguousItems, 0),
  };
  // The reference pass (one per report) is part of the run's cost.
  const stats = withReferenceStatus(
    references
      ? {
          ...jobStats,
          promptTokens: jobStats.promptTokens + references.usage.promptTokens,
          completionTokens:
            jobStats.completionTokens + references.usage.completionTokens,
          llmCalls:
            jobStats.llmCalls +
            references.stats.batches +
            references.stats.retries,
        }
      : jobStats,
  );
  await writeFile(
    path.join(outDir, "run-1.json"),
    JSON.stringify(
      {
        stats,
        warnings: [],
        bundle: stats.status === "ok" ? bundle : null,
        agentic: {
          mode: groupsMode ? "groups" : SINGLE,
          referenceMode: groupsMode ? null : referenceMode,
          plan,
          valuesPerRun: combined?.valuesPerRun ?? null,
          recovered: resultsDir !== null,
          inputs,
          model: config?.model ?? MODEL,
          reasoningEffort: config?.reasoning_effort ?? "medium",
          fingerprint:
            config?.implementation_fingerprint ??
            previous?.agentic?.fingerprint ??
            null,
          referencesMissing: referencesExpected && references === null,
          ambiguousItems: merged.ambiguousItems,
          usage: envelope.usage,
          jobs: loaded.map(({ group, envelope: e }) => {
            const j = e as {
              execution_status?: string;
              usage?: unknown;
              repair?: { repairs?: number };
            };
            return {
              group,
              jobId: loggedIds.get(group) ?? acceptedJobIds.get(group) ?? null,
              status: j.execution_status ?? null,
              repairs: j.repair?.repairs ?? null,
              usage: j.usage ?? null,
            };
          }),
          references: references
            ? {
                model: references.model,
                entries: references.entries.length,
                stats: references.stats,
                usage: references.usage,
              }
            : null,
        },
      },
      null,
      2,
    ),
  );
  await writeFile(path.join(outDir, "runs.md"), runsTableMarkdown([stats]));
  for (const job of jobs)
    console.log(`job ${job.group} ${job.jobId} exit ${job.exitCode}`);
  console.log(
    `run 1: ${stats.status}${stats.error ? ` (${stats.error})` : ""}; status ${envelope.execution_status}`,
  );
  console.log(`Wrote ${outDir}`);
  if (stats.status === "failed") {
    process.exitCode = 1;
  }
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url
) {
  main().catch((err) => {
    console.error(
      redactSecrets(
        err instanceof Error ? (err.stack ?? err.message) : String(err),
      ),
    );
    process.exitCode = 1;
  });
}
