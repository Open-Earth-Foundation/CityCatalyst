export type CrvaOwner = "core-documents" | "pdf-extractor" | "crva-service";

export interface CrvaUpstream {
  owner: CrvaOwner;
  baseUrl: string;
}

/**
 * Decides which service owns a CRVA proxy path (segments after `/crva/`).
 * Rules are ordered; the first match wins and unknown paths return null.
 *
 * In this PR every owner is the mock CRVA service. The first two rows
 * (`core-documents`, `pdf-extractor`) move to in-app services later.
 */
export function resolveCrvaUpstream(path: string[]): CrvaUpstream | null {
  const owner = resolveOwner(path);
  if (!owner) return null;
  return {
    owner,
    baseUrl: process.env.CRVA_API_URL ?? "http://localhost:8082",
  };
}

function resolveOwner(path: string[]): CrvaOwner | null {
  const [first, , third] = path;
  if (first === "crva" && third === "documents") return "core-documents";
  if (first === "documents") return "core-documents";
  if (first === "extraction-runs") return "pdf-extractor";
  if (first === "crva" || first === "terms") return "crva-service";
  return null;
}
