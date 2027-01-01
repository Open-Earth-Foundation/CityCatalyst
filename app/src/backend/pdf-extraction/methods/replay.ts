import { readFile } from "node:fs/promises";
import path from "node:path";
import type {
  ExtractionMethodInput,
  ExtractionStep,
  PdfDataExtractionMethod,
} from "../contracts";

export interface SavedResponse {
  capturedAt: string;
  synthetic: boolean;
  model: string | null;
  usage: { promptTokens: number; completionTokens: number };
  envelope: { data: unknown; fields?: unknown };
}

const RESPONSES_DIR = path.join(
  process.cwd(),
  "src/backend/pdf-extraction/methods/replay/responses",
);

export function savedResponseName(
  contentHash: string,
  adapterId: string,
  adapterVersion: string,
): string {
  return `${contentHash}.${adapterId}@${adapterVersion}.json`;
}

const CONTENT_HASH = /^[0-9a-f]{64}$/;
const SAFE_NAME_PART = /^[a-z0-9._-]+$/i;

async function loadFromDisk(name: string): Promise<string | null> {
  const file = path.resolve(RESPONSES_DIR, name);
  if (path.dirname(file) !== path.resolve(RESPONSES_DIR)) return null;
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function isSavedResponse(value: unknown): value is SavedResponse {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Partial<SavedResponse>;
  return (
    typeof v.envelope === "object" &&
    v.envelope !== null &&
    "data" in v.envelope &&
    typeof v.usage?.promptTokens === "number" &&
    typeof v.usage?.completionTokens === "number" &&
    (v.model === null || typeof v.model === "string")
  );
}

/** Returns the saved model response for a known document instead of calling a model. */
export function createReplayMethod(
  load: (name: string) => Promise<string | null> = loadFromDisk,
): PdfDataExtractionMethod {
  async function run(input: ExtractionMethodInput): Promise<ExtractionStep> {
    // The key becomes a file name: nothing in it may leave the responses folder.
    if (
      !CONTENT_HASH.test(input.contentHash) ||
      !SAFE_NAME_PART.test(input.adapter.id) ||
      !SAFE_NAME_PART.test(input.adapter.version)
    ) {
      return {
        state: "failed",
        issue: {
          code: "no_saved_response",
          message: "No saved response: invalid content hash or adapter key",
        },
      };
    }
    const name = savedResponseName(
      input.contentHash,
      input.adapter.id,
      input.adapter.version,
    );
    const text = await load(name);
    if (text === null) {
      return {
        state: "failed",
        issue: {
          code: "no_saved_response",
          message: `No saved response ${name}`,
        },
      };
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      return {
        state: "failed",
        issue: {
          code: "invalid_model_output",
          message: `Saved response ${name} is not valid JSON`,
        },
        rawOutput: text,
      };
    }
    if (!isSavedResponse(parsed)) {
      return {
        state: "failed",
        issue: {
          code: "invalid_model_output",
          message: `Saved response ${name} is not a saved response`,
        },
        rawOutput: text,
      };
    }
    return {
      state: "complete",
      rawOutput: parsed.envelope,
      candidates: parsed.envelope.data,
      // A saved response does not say what the model read: replay declares
      // every artifact of the run, the page text that code checks quotes
      // against.
      sourceArtifacts: [...input.sourceArtifacts],
      usage: {
        model: parsed.model,
        promptTokens: parsed.usage.promptTokens,
        completionTokens: parsed.usage.completionTokens,
      },
    };
  }

  return {
    id: "replay",
    version: "1",
    start: (input) => run(input),
    resume: (input) => run(input),
  };
}
