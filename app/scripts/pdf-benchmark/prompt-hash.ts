import { createHash } from "node:crypto";
import { correctPrompt } from "@/backend/visual-pdf/extract";
import { ghgiTask } from "@/backend/visual-pdf/ghgi";

/** Fingerprint the three static prompts, independently of the benchmark case. */
export function promptHash(): string {
  const { selectionPrompt, prompt } = ghgiTask({ city: "", year: 0 });
  return createHash("sha256")
    .update(JSON.stringify([selectionPrompt, correctPrompt, prompt]))
    .digest("hex")
    .slice(0, 12);
}
