/**
 * Per-case inputs for the agentic GHGI extraction pipeline: the user prompt is
 * the pipeline's `ghgi.md` plus a `case_context` line with city, year and a
 * neutral guidance text (no answer-key information).
 */
import { loadManifest } from "@/backend/ingestion-benchmark/selection";

/** Same text Mirco's catalogue uses for cases that are not total-only (pinned by the parity test). */
export const NEUTRAL_GUIDANCE =
  "Select the report's requested GPC inventory total and preserve its declared reporting boundary. Keep gross emissions, removals and net emissions separate; do not discard relevant AFOLU rows merely because their values are negative.";

export type HarnessCase = {
  id: string;
  city: string;
  year: number | null;
  fileName: string;
};

export const HELD_OUT = [
  "C-027",
  "C-028",
  "C-029",
  "C-030",
  "C-031",
  "C-033",
  "C-034",
  "C-035",
  "C-036",
];

export function loadCases(manifestPath: string, ids: string[]): HarnessCase[] {
  const manifest = loadManifest(manifestPath);
  return ids.map((id) => {
    const found = manifest.find((c) => c.id === id);
    if (!found) throw new Error(`${id} is not in cases.json`);
    return {
      id: found.id,
      city: found.city,
      year: found.year ?? null,
      fileName: found.fileName,
    };
  });
}

function escapeNonAscii(json: string): string {
  // Python's ensure_ascii escapes everything outside space..~ (JSON.stringify already
  // escapes control characters); astral code points become surrogate pairs.
  return json.replace(
    /[^\x20-\x7e]/g,
    (ch) => String.raw`\u` + ch.charCodeAt(0).toString(16).padStart(4, "0"),
  );
}

/** Python `json.dumps(value)` (default separators, ensure_ascii). */
export function pyJsonDumps(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(pyJsonDumps).join(", ")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).map(
      ([k, v]) => `${pyJsonDumps(k)}: ${pyJsonDumps(v)}`,
    );
    return `{${entries.join(", ")}}`;
  }
  return escapeNonAscii(JSON.stringify(value));
}

export function cityLabel(c: HarnessCase): string {
  return `${c.id} · ${c.city} · ${c.year} · canonical`;
}

export function buildUserPrompt(basePrompt: string, c: HarnessCase): string {
  const context = { city: c.city, year: c.year, guidance: NEUTRAL_GUIDANCE };
  // Python reads the prompt in text mode (universal newlines); match it for CRLF checkouts.
  const base = basePrompt.replace(/\r\n?/g, "\n");
  return `${base}\ncase_context: ${pyJsonDumps(context)}`;
}
