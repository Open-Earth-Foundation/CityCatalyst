import type { Interpretation } from "@/backend/pdf-extraction/contracts";

type WrongReading = {
  patch: Partial<Interpretation>;
  effect: "wronglyAccepted" | "wronglyRejected";
};

/**
 * The slips a model makes on each rule's sentences, that removed code rules
 * used to catch (or, for the year rules, to wave through).
 * `patch` is applied over the careful reading of every case of the rule, its
 * `readings` over the careful ones.
 * `effect` is how the scoring helper must count it where no code check also
 * catches the sentence: a wrong reading that verifies is "wronglyAccepted",
 * one that leaves a verifiable row inconclusive is "wronglyRejected". The slash
 * rate, the dash range and the "did not reach" bound have no code check.
 */
export const WRONG_READINGS: Record<string, WrongReading[]> = {
  // "1.2 tCO2e per capita" read as a plain amount.
  RATE: [{ patch: { quantity: ["absolute"] }, effect: "wronglyAccepted" }],
  // "less than", "about", "up to" read as a stated amount.
  LIMIT_PREFIX: [
    { patch: { quantity: ["absolute"] }, effect: "wronglyAccepted" },
  ],
  // "approximately 10-15 tCO2e per resident" read as a stated amount of 10.
  QUANTITY_SET: [
    { patch: { quantity: ["absolute"] }, effect: "wronglyAccepted" },
  ],
  // "published in 2023" read as the reporting year.
  PUBLICATION_YEAR: [
    { patch: { readings: { year: "reporting" } }, effect: "wronglyAccepted" },
  ],
  // The year rules needed an emissions or reporting subject near the year. A
  // model that takes any printed year for the reporting year over-accepts the
  // "other_year" cases; one unsure of the subject rejects the plain ones.
  EMISSIONS_SUBJECT: [
    { patch: { readings: { year: "reporting" } }, effect: "wronglyAccepted" },
    { patch: { readings: { year: "unclear" } }, effect: "wronglyRejected" },
  ],
  SCOPE_AMOUNT_SUBJECT: [
    { patch: { readings: { year: "reporting" } }, effect: "wronglyAccepted" },
    { patch: { readings: { year: "unclear" } }, effect: "wronglyRejected" },
  ],
  REPORTING_SUBJECT: [
    { patch: { readings: { year: "reporting" } }, effect: "wronglyAccepted" },
    { patch: { readings: { year: "other" } }, effect: "wronglyRejected" },
  ],
  // "millones" read as a thousand: the value verifies with the wrong amount.
  SCALE: [{ patch: { multiplier: 1000 }, effect: "wronglyAccepted" }],
  // "were NOT 1200 tCO2e" read as an affirmation.
  NEGATION: [{ patch: { statement: "affirmed" }, effect: "wronglyAccepted" }],
};
