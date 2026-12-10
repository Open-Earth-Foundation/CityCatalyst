import { describe, it } from "@jest/globals";

import { WEBHOOK_EVENT_TYPES } from "@/backend/webhooks/events";

import { expectConvention, violationMap } from "./helpers";

const TEST_FILE = "tests/conventions/webhook-event-names.agent.ts";

// Past-tense verbs that do not end in "ed"; extend when a real event needs one.
const IRREGULAR_PAST_TENSE = new Set([
  "built",
  "done",
  "made",
  "paid",
  "run",
  "sent",
  "set",
]);

function problem(eventType: string): string | null {
  const m = eventType.match(/^([a-z]+)\.([a-z]+(?:_[a-z]+)*)(?:\.v\d+)?$/);
  if (!m) return "must be lowercase {domain}.{past_tense_verb}[.vN]";
  const verb = m[2].split("_").pop()!;
  if (!verb.endsWith("ed") && !IRREGULAR_PAST_TENSE.has(verb)) {
    return `"${m[2]}" does not read as a past-tense verb`;
  }
  return null;
}

describe("webhook event type names (src/backend/webhooks/events.ts)", () => {
  it("lists event types", () => {
    if (WEBHOOK_EVENT_TYPES.length === 0)
      throw new Error("WEBHOOK_EVENT_TYPES is empty.");
  });

  it("names every event {domain}.{past_tense_verb}[.vN] in lowercase", () => {
    expectConvention({
      rule: "webhook-event-name",
      fix: 'Name events after the completed fact as lowercase `{domain}.{past_tense_verb}`, e.g. "inventory.published" or "datasource.connected"; append ".v2" (etc.) only for a breaking payload change.',
      violations: violationMap(
        WEBHOOK_EVENT_TYPES.flatMap((t): [string, string][] => {
          const p = problem(t);
          return p ? [[t, p]] : [];
        }),
      ),
      testFile: TEST_FILE,
    });
  });
});
