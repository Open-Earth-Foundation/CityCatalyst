/** Run from app/. Only the offline scorer reads the answer key. */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { parseEnv } from "node:util";
import { strict as assert } from "node:assert";
import {
  buildMistralOcrRequest,
  mergeMistralPages,
} from "@/backend/MistralOcrService";
import { getPdfOcrConfig } from "@/backend/pdf-ocr-config";
import {
  correctVisualPage,
  selectVisualPages,
} from "@/backend/visual-pdf/extract";
import { ghgiTask } from "@/backend/visual-pdf/ghgi";
import { openPdf } from "@/backend/visual-pdf/render";
import {
  createLLMClient,
  loadLLMFileConfig,
  type LLMClient,
} from "@/modules/shared/llm";

const baseline = "49129f7351658079f28685c721226d688a2f0101";
const root = resolve(
  process.argv.slice(2).find((arg) => !arg.startsWith("--")) ??
    "benchmarks/markdown/out",
);
const env = parseEnv(readFileSync(".env", "utf8"));
const router = "https://openrouter.ai/api/v1";
const digest = (bytes: Buffer | string) =>
  createHash("sha256").update(bytes).digest("hex");

async function cached<T>(path: string, run: () => Promise<T>): Promise<T> {
  if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8"));
  const value = await run();
  writeFileSync(path, JSON.stringify(value), { flag: "wx" });
  return value;
}

// The file parser returns page Markdown as annotations. The carrier model's
// reply is discarded. It cannot change any of the scored text.
async function routerOcr(bytes: Buffer, input: string) {
  const filename = input + ".pdf";
  const { ann } = await cached(join(root, input, "router.json"), async () => {
    assert(env.OPENROUTER_API_KEY, "Missing OPENROUTER_API_KEY in app/.env");
    const response = await fetch(router + "/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + env.OPENROUTER_API_KEY,
      },
      body: JSON.stringify({
        model: "openai/gpt-4o-mini",
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "Reply with OK only." },
              {
                type: "file",
                file: {
                  filename,
                  file_data:
                    "data:application/pdf;base64," + bytes.toString("base64"),
                },
              },
            ],
          },
        ],
        plugins: [{ id: "file-parser", pdf: { engine: "mistral-ocr" } }],
        max_tokens: 5,
      }),
      signal: AbortSignal.timeout(180_000),
    });
    const data = await response.json();
    const ann =
      data.choices?.[0]?.message.annotations ??
      data.error?.metadata?.file_annotations;
    assert(ann, "No OCR annotations. HTTP " + response.status);
    return { ann, usage: data.usage };
  });
  const parts: { type: string; text: string }[] = ann[0].file.content;
  assert.equal(parts[0].text, '<file name="' + filename + '">');
  assert.equal(parts.at(-1)?.text, "</file>");
  assert.equal(
    parts.length,
    32,
    "Expected exactly one text part per physical page",
  );
  return {
    model: "openrouter/mistral-ocr",
    pages: parts.slice(1, -1).map((part, index) => {
      assert.equal(part.type, "text");
      // US Letter dimensions in points. This transport provides no separate
      // furniture, bounding boxes or layout blocks. Do not infer them from gold.
      return {
        index,
        markdown: part.text,
        dimensions: { width: 612, height: 792, dpi: 72 },
        blocks: [],
      };
    }),
  };
}

const useRouter = process.argv.includes("--router-ocr");
async function ocr(pdf: Buffer, input: string) {
  if (useRouter) return routerOcr(pdf, input);
  assert(env.MISTRAL_API_KEY, "Missing MISTRAL_API_KEY in app/.env");
  const config = getPdfOcrConfig();
  const response = await fetch("https://api.mistral.ai/v1/ocr", {
    method: "POST",
    headers: {
      Authorization: "Bearer " + env.MISTRAL_API_KEY,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(
      buildMistralOcrRequest(
        "data:application/pdf;base64," + pdf.toString("base64"),
        config.model,
        "none",
      ),
    ),
    signal: AbortSignal.timeout(config.requestTimeoutMs),
  });
  assert(response.ok, "Mistral HTTP " + response.status);
  return response.json();
}

// Load only the pinned merger and adapter. Both use the same production
// splitOcrPages and StructuredDocumentArtifact as the current checkout.
async function david() {
  const snapshot = mkdtempSync("benchmarks/markdown/.baseline-");
  try {
    execFileSync("git", [
      "diff",
      "--quiet",
      baseline,
      "--",
      "src/backend/ingest/plugins/ccra/extract-crva-fields.ts",
      "src/backend/StructuredDocumentArtifact.ts",
      "src/backend/MistralVisualAnnotation.ts",
      "src/backend/pdf-ocr-config.ts",
    ]);
    const archive = execFileSync(
      "git",
      [
        "archive",
        baseline,
        "src/backend/MistralOcrService.ts",
        "src/backend/pdf-extraction",
      ],
      { maxBuffer: 10_000_000 },
    );
    execFileSync("tar", ["-xf", "-", "-C", snapshot], { input: archive });
    const base = resolve(snapshot, "src/backend");
    const { mergeMistralPages: merge } = await import(
      base + "/MistralOcrService.ts"
    );
    const { pageTextFromOcrResult } = await import(
      base + "/pdf-extraction/host/citycatalyst.ts"
    );
    return (raw: unknown, expected: string): string[] => {
      const merged = merge(raw, getPdfOcrConfig().model);
      assert.equal(merged.markdown, expected);
      const pages = pageTextFromOcrResult(merged).pages;
      return Array.from(
        { length: merged.pageCount },
        (_, i) => pages.get(i + 1).text,
      );
    };
  } finally {
    rmSync(snapshot, { recursive: true, force: true });
  }
}

assert(env.OPENROUTER_API_KEY, "Missing OPENROUTER_API_KEY in app/.env");
const referenceAdapter = await david();
const config = loadLLMFileConfig();
const model = {
  ...config.models.visual_pdf,
  name: "openai/" + config.models.visual_pdf.name,
};
const client = createLLMClient({
  ...config,
  apiKey: env.OPENROUTER_API_KEY,
  baseURL: router,
  provider: "openai",
  models: { ...config.models, visual_pdf: model },
});

const extended = process.argv.includes("--extended");
const variants = {
  terra: { name: "openai/gpt-6.1-terra", reasoningEffort: "medium" },
  luna: { name: "openai/gpt-6-luna", reasoningEffort: "high" },
} as const;

// Evaluate generic visual correction before any domain-specific page selection.
async function correctDocument(bytes: Buffer, pages: string[], dir: string) {
  const loading = openPdf(bytes);
  try {
    const pdf = await loading.promise;
    assert.equal(pdf.numPages, pages.length);
    const jobs = Object.entries(variants).map(([key, spec]) => {
      const llm = createLLMClient({
        ...config,
        apiKey: env.OPENROUTER_API_KEY!,
        baseURL: router,
        provider: "openai",
        timeoutMs: 420_000,
        maxRetries: 2,
        models: { ...config.models, visual_pdf: spec },
      });
      const folder = join(dir, key);
      mkdirSync(folder, { recursive: true });
      const results = [...pages];
      const processPage = async (n: number) => {
        const name = join(folder, "page-" + n);
        const corrected = await cached(name + ".json", () =>
          correctVisualPage(pdf, n, pages[n - 1], false, {
            async complete(options) {
              const reply = await llm.complete(options);
              const data = reply.raw as { usage?: { cost?: number } };
              writeFileSync(
                name + "-usage.json",
                JSON.stringify({
                  ...spec,
                  model: reply.model,
                  usage: reply.usage,
                  finish: reply.finishReason,
                  cost: data.usage?.cost,
                }),
              );
              return reply;
            },
          }),
        );
        results[n - 1] = corrected.markdown;
        console.log(dir, key, n, corrected.markdown.length);
      };
      return {
        processPage,
        save: () =>
          writeFileSync(
            join(dir, key + ".json"),
            JSON.stringify(results, null, 2) + "\n",
          ),
      };
    });
    // Resume either model independently. Run the new layouts first.
    const order = pages.map((_, i) => ((i + 30) % pages.length) + 1);
    const work = order.flatMap((n) =>
      jobs.map((job) => () => job.processPage(n)),
    );
    const failures: unknown[] = [];
    const worker = async () => {
      for (let next = work.shift(); next; next = work.shift()) {
        try {
          await next();
        } catch (err) {
          failures.push(err);
          if (failures.length >= 3) work.length = 0;
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    if (failures.length)
      throw new AggregateError(
        failures,
        "Incomplete pages. Resume from cache.",
      );
    for (const job of jobs) job.save();
  } finally {
    await loading.destroy();
  }
}

async function compare(input: string) {
  const bytes = readFileSync(join(root, input + ".pdf"));
  const dir = join(root, input);
  mkdirSync(dir, { recursive: true });
  const save = (name: string, value: unknown) =>
    writeFileSync(
      join(dir, name + ".json"),
      JSON.stringify(value, null, 2) + "\n",
    );
  const id = {
    pdf: digest(bytes),
    ocr: useRouter ? "openrouter/mistral-ocr" : getPdfOcrConfig().model,
    model: extended ? variants : model,
    baseline,
    implementation: ["extract", "render", "ghgi"].map((file) =>
      digest(readFileSync("src/backend/visual-pdf/" + file + ".ts")),
    ),
  };
  assert.deepEqual(
    await cached(join(dir, "manifest.json"), async () => id),
    id,
    "Use a new run directory after changing inputs or code",
  );
  const raw = await cached(join(dir, "ocr.json"), () => ocr(bytes, input));
  const result = mergeMistralPages(raw, id.ocr);
  const pages = result.pageMarkdown;
  assert.equal(pages.length, extended ? 42 : 30);
  save("shared", pages);
  save("david", referenceAdapter(raw, result.markdown));
  console.log(
    input,
    result.model,
    "shared OCR verified against",
    baseline.slice(0, 9),
  );
  if (extended) return correctDocument(bytes, pages, dir);
  const track = (name: string): Pick<LLMClient, "complete"> => ({
    async complete(opts) {
      const reply = await client.complete(opts);
      const data = reply.raw as { usage?: { cost?: number } };
      save(name + "-usage", {
        model: reply.model,
        usage: reply.usage,
        cost: data.usage?.cost,
      });
      return reply;
    },
  });
  const task = ghgiTask({ city: "Harborfield", year: 2025 });
  const selection = await cached(join(dir, "selected.json"), () =>
    selectVisualPages(
      pages.map((markdown, i) => ({
        markdown,
        page: i + 1,
        uncertainties: [],
      })),
      task,
      track("selected"),
    ),
  );
  console.log(input, "selection", selection);
  const loading = openPdf(bytes);
  const corrected = [...pages];
  try {
    const pdf = await loading.promise;
    assert.equal(pdf.numPages, pages.length);
    for (const mode of ["ghgi", "full"]) {
      const ids =
        mode === "ghgi"
          ? selection
          : pages.map((_, i) => i + 1).filter((n) => !selection.includes(n));
      for (let i = 0; i < ids.length; i += 3) {
        await Promise.all(
          ids.slice(i, i + 3).map(async (n) => {
            const name = "page-" + n;
            const page = await cached(join(dir, name + ".json"), () =>
              correctVisualPage(
                pdf,
                n,
                pages[n - 1],
                mode === "ghgi",
                track(name),
              ),
            );
            corrected[n - 1] = page.markdown;
            console.log(input, mode, n, page.markdown.length);
          }),
        );
      }
      save(mode, corrected);
    }
  } finally {
    await loading.destroy();
  }
}
if (extended) {
  assert(!useRouter, "The paired 42-page test uses direct Mistral OCR.");
  const files = ["digital", "scan", "stress"];
  const results = await Promise.allSettled(files.map(compare));
  for (const result of results)
    if (result.status === "rejected") throw result.reason;
} else {
  for (const input of process.argv.includes("--stress-only")
    ? ["stress"]
    : ["digital", "scan"])
    await compare(input);
}
