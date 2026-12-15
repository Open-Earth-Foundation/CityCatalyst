import type { Interpretation } from "@/backend/pdf-extraction/contracts";

/**
 * One wrong reading per rule, the slip a model makes that the removed
 * word-based rules used to catch (or, for the year rules, to wave through).
 * `patch` is applied over the careful reading of every case of the rule.
 * `effect` is how the scoring helper must count it where no code check also
 * catches the sentence: a wrong reading that verifies is "wronglyAccepted",
 * one that sends a verifiable row to review is "wronglyRejected". QUANTITY_SET
 * (a dash range) has none: the range check in code reviews it under any reading.
 */
export const WRONG_READINGS: Record<
  string,
  {
    patch: Partial<Interpretation>;
    effect: "wronglyAccepted" | "wronglyRejected";
  }
> = {
  // "1.2 tCO2e per capita" read as a plain amount.
  RATE: { patch: { quantity: ["absolute"] }, effect: "wronglyAccepted" },
  // "less than", "about", "up to" read as a stated amount.
  LIMIT_PREFIX: {
    patch: { quantity: ["absolute"] },
    effect: "wronglyAccepted",
  },
  // "published in 2023" read as the reporting year.
  PUBLICATION_YEAR: {
    patch: { period: "reporting" },
    effect: "wronglyAccepted",
  },
  // The year rules required an emissions or reporting subject near the year;
  // a model unsure of the subject says the period is unclear.
  EMISSIONS_SUBJECT: {
    patch: { period: "unclear" },
    effect: "wronglyRejected",
  },
  SCOPE_AMOUNT_SUBJECT: {
    patch: { period: "unclear" },
    effect: "wronglyRejected",
  },
  REPORTING_SUBJECT: { patch: { period: "other" }, effect: "wronglyRejected" },
  // "were NOT 1200 tCO2e" read as an affirmation.
  NEGATION: { patch: { statement: "affirmed" }, effect: "wronglyAccepted" },
};
