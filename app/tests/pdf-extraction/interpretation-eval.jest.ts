import { describe, expect, it } from "@jest/globals";
import {
  LANGS,
  loadCases,
  observationVerdict,
  scoreInterpretations,
  type EvalCase,
  type Lang,
} from "./interpretation-scoring";
import { WRONG_READINGS } from "./fixtures/eval/wrong-readings";

/**
 * Evaluation cases for the model: the same statements in English, Portuguese
 * and Spanish, each with the interpretation a careful reader gives and the
 * outcome the observation should have. The pipeline must give that outcome
 * for the careful reading, so a model run's score measures the model and not
 * the code. See fixtures/README.md.
 */
const cases = loadCases();
const expectedReadings = Object.fromEntries(
  cases.map((c) => [c.id, c.expectedInterpretation]),
);
const REMOVED_RULES = [
  "RATE",
  "LIMIT_PREFIX",
  "EMISSIONS_SUBJECT",
  "SCOPE_AMOUNT_SUBJECT",
  "REPORTING_SUBJECT",
  "PUBLICATION_YEAR",
];
// Cases per language the wrong reading turns into a wrong outcome. The dash
// range ("10-15 tCO2e") stays inconclusive under any reading because the unit
// does not follow its first amount; the "did not reach" bound
// stays inconclusive only because the NEGATION patch keeps its quantity ["bound"].
// The Portuguese and Spanish "published after" sentences print a comma between
// the amount and the year ("1.234.567 tCO2e, segundo ... 2023"), which the
// same-clause check leaves inconclusive under any reading; the English one has none.
const WRONG_OUTCOMES: Record<string, number | Record<Lang, number>> = {
  "RATE wronglyAccepted": 4,
  "LIMIT_PREFIX wronglyAccepted": 5,
  "PUBLICATION_YEAR wronglyAccepted": { en: 2, pt: 1, es: 1 },
  "EMISSIONS_SUBJECT wronglyAccepted": 1,
  "EMISSIONS_SUBJECT wronglyRejected": 2,
  "SCOPE_AMOUNT_SUBJECT wronglyAccepted": 1,
  "SCOPE_AMOUNT_SUBJECT wronglyRejected": 2,
  "REPORTING_SUBJECT wronglyAccepted": 1,
  "REPORTING_SUBJECT wronglyRejected": 2,
  "NEGATION wronglyAccepted": 1,
  // A wrong multiplier verifies a wrong amount, in prose and under a header.
  "SCALE wronglyAccepted": 2,
};
const ofRule = (rule: string) => cases.filter((c) => c.rule === rule);

describe("careful readings", () => {
  it.each(cases.map((c) => [c.id, c] as const))(
    "%s gives its expected observation",
    (_id, c) => {
      expect(observationVerdict(c, c.expectedInterpretation)).toBe(
        c.expectedObservation,
      );
    },
  );

  it("expects an observation verified only for an affirmed absolute amount of one scope and its reporting period", () => {
    const verifiedReadings = (c: EvalCase) => {
      const { statement, quantity, period, scope } = c.expectedInterpretation;
      // A field without a scope claim (population) reads no scope.
      const noScopeClaim = !("scope" in c.candidate.printed);
      return (
        statement === "affirmed" &&
        quantity?.join() === "absolute" &&
        (period === null || period === "reporting") &&
        (scope === "1" ||
          scope === "2" ||
          scope === "3" ||
          (noScopeClaim && scope === undefined))
      );
    };
    expect(
      cases
        .filter(
          (c) => verifiedReadings(c) !== (c.expectedObservation === "verified"),
        )
        .map((c) => c.id),
    ).toEqual([]);
  });

  it("has every example in every language and every rule's wrong reading", () => {
    const examples = new Set(cases.map((c) => c.id.replace(/\.[a-z]+$/, "")));
    for (const example of examples)
      expect(
        cases.filter((c) => c.id.startsWith(example + ".")).map((c) => c.lang),
      ).toEqual([...LANGS]);
    expect(Object.keys(WRONG_READINGS).sort()).toEqual(
      [...REMOVED_RULES, "NEGATION", "SCALE"].sort(),
    );
    expect(new Set(cases.map((c) => c.rule))).toEqual(
      new Set([...REMOVED_RULES, "NEGATION", "QUANTITY_SET", "SCALE"]),
    );
  });

  it("has a regex baseline for every example the removed rules could see", () => {
    // Examples added with the interpretation (Piotr's and Mirco's) have none.
    const added =
      /^(negation|quantity_set|scale|rate\.for_each|[a-z_]+\.other_year)\./;
    expect(
      cases
        .filter((c) => (c.regexBaseline === null) !== added.test(c.id))
        .map((c) => c.id),
    ).toEqual([]);
  });
});

describe("scoring helper", () => {
  it("scores the expected readings with no wrong outcome in any language", () => {
    const score = scoreInterpretations(expectedReadings);
    for (const lang of LANGS)
      expect(score[lang]).toMatchObject({
        wronglyAccepted: 0,
        wronglyRejected: 0,
        unscored: 0,
      });
  });

  it("counts the removed rules' mistakes next to it", () => {
    const score = scoreInterpretations(expectedReadings);
    // The English-only rules: in Portuguese and Spanish they let "por
    // habitante" and the limit words through (7) and left six correct years
    // inconclusive; in English they missed only "came to" (1).
    expect(
      Object.fromEntries(LANGS.map((l) => [l, score[l].regexBaseline])),
    ).toEqual({
      en: { cases: 16, wronglyAccepted: 0, wronglyRejected: 1 },
      pt: { cases: 16, wronglyAccepted: 7, wronglyRejected: 6 },
      es: { cases: 16, wronglyAccepted: 7, wronglyRejected: 6 },
    });
  });

  it.each(
    Object.entries(WRONG_READINGS).flatMap(([rule, readings]) =>
      readings.map(
        ({ patch, effect }) =>
          [`${rule} ${effect}`, rule, patch, effect] as const,
      ),
    ),
  )(
    "counts the recorded wrong reading %s in every language",
    (key, rule, patch, effect) => {
      const wrong = ofRule(rule);
      const readings = {
        ...expectedReadings,
        ...Object.fromEntries(
          wrong.map((c) => [c.id, { ...c.expectedInterpretation, ...patch }]),
        ),
      };
      const score = scoreInterpretations(readings);
      const other =
        effect === "wronglyAccepted" ? "wronglyRejected" : "wronglyAccepted";
      for (const lang of LANGS) {
        // A sentence a code check also catches is not a wrong outcome,
        // whatever the reading says.
        const inLang = wrong.filter((c) => c.lang === lang);
        const counted = inLang.filter(
          (c) =>
            (observationVerdict(c, readings[c.id]) === "verified") !==
            (c.expectedObservation === "verified"),
        ).length;
        const expected = WRONG_OUTCOMES[key];
        expect(counted).toBe(
          typeof expected === "number" ? expected : expected[lang],
        );
        expect(score[lang][effect]).toBe(counted);
        expect(score[lang][other]).toBe(0);
      }
    },
  );

  it("rejects an unknown case id and reports a case without a reading", () => {
    expect(() =>
      scoreInterpretations({ "no.such.case": cases[0].expectedInterpretation }),
    ).toThrow("Unknown case ids: no.such.case");
    const score = scoreInterpretations({
      [cases[0].id]: cases[0].expectedInterpretation,
    });
    expect(score.en.cases).toBe(1);
    expect(score.en.unscored).toBe(
      cases.filter((c) => c.lang === "en").length - 1,
    );
  });

  it("prints the score of the careful readings", () => {
    const score = scoreInterpretations(expectedReadings);
    console.log(
      `Interpretation eval\n${LANGS.map(
        (l) =>
          `${l}: ${score[l].cases} cases, careful reading wrongly accepted ${score[l].wronglyAccepted} / rejected ${score[l].wronglyRejected}; ` +
          `regex baseline over ${score[l].regexBaseline.cases} wrongly accepted ${score[l].regexBaseline.wronglyAccepted} / rejected ${score[l].regexBaseline.wronglyRejected}`,
      ).join("\n")}`,
    );
  });
});
