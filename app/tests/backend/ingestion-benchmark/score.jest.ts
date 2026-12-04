import { describe, expect, it } from "@jest/globals";
import type {
  KeyFile,
  KeyRow,
} from "@/backend/ingestion-benchmark/answer-keys";
import {
  isGpcExcluded,
  parseRefs,
  scoreFile,
  type StoredValue,
} from "@/backend/ingestion-benchmark/score";
import { STRUCTURED_PROFILE } from "@/backend/ingestion-benchmark/profiles";
import { toCanonical } from "@/util/notation-keys";
import { cases } from "../../helpers/cases";

function row(partial: Partial<KeyRow>): KeyRow {
  return {
    row: 1,
    description: "row",
    year: 2021,
    value: null,
    gpc: "",
    scope: "",
    ambiguous: false,
    rowType: "Value",
    notation: "",
    scored: true,
    note: "",
    ...partial,
  };
}

function keyFile(rows: KeyRow[], extra: Partial<KeyFile> = {}): KeyFile {
  return {
    id: "T-001",
    city: "Test",
    country: "Testland",
    year: 2021,
    fileName: "test.pdf",
    expectedTotal: 300,
    toleranceText: "±1 t",
    tolerance: 1,
    totalTolerance: 1,
    keyValueRows: rows.filter((item) => item.rowType.startsWith("Value"))
      .length,
    rows,
    distractors: [],
    ...extra,
  };
}

const stored = (
  gpc: string,
  scope: string,
  valueT: number,
  extra: Partial<StoredValue> = {},
): StoredValue => ({
  gpc,
  scope,
  valueT,
  omit: false,
  notation: null,
  ...extra,
});

describe("parseRefs", () => {
  it("reads single, multiple, wildcard and parenthesised refs", () => {
    expect(parseRefs("I.1.1")).toEqual({ refs: ["I.1.1"], alternates: [] });
    expect(parseRefs("I.1.1 / I.2.1 / I.3.1").refs).toEqual([
      "I.1.1",
      "I.2.1",
      "I.3.1",
    ]);
    expect(parseRefs("I.1.x (all scopes)").refs).toEqual(["I.1.x"]);
    expect(parseRefs("I.2.1 (alt. I.4.4)")).toEqual({
      refs: ["I.2.1"],
      alternates: ["I.4.4"],
    });
    expect(parseRefs("To confirm (I.4.x)").refs).toEqual(["I.4.x"]);
    expect(parseRefs("To confirm").refs).toEqual([]);
    expect(parseRefs("IV (IV.1, IV.2)").refs).toEqual(["IV.1", "IV.2"]);
  });
});

describe("scoreFile", () => {
  const rows = [
    row({ description: "res s1", value: 100, gpc: "I.1.1", scope: "1" }),
    row({ description: "res s2", value: 150, gpc: "I.1.2", scope: "2" }),
    row({
      description: "grid",
      value: 50,
      gpc: "I.4.4",
      scope: "1",
      rowType: "Value (not in total)",
    }),
  ];

  it("scores rows, totals, misplaced values and distractors", () =>
    cases({
      "scores a perfect import": () => {
        const score = scoreFile(keyFile(rows, { expectedTotal: 250 }), [
          stored("I.1.1", "1", 100),
          stored("I.1.2", "2", 150),
          stored("I.4.4", "1", 50, { omit: true }),
        ]);
        expect(score.keyValueRows).toBe(3);
        expect(score.rowRecall).toBe(1);
        expect(score.rowPrecision).toBe(1);
        expect(score.valueAccuracy).toBe(1);
        expect(score.classificationAccuracy).toBe(1);
        expect(score.storedTotal).toBe(250);
        expect(score.totalWithinTolerance).toBe(true);
        expect(score.unexpectedStored).toEqual([]);
      },

      "counts a missing row and a wrong total": () => {
        const score = scoreFile(keyFile(rows, { expectedTotal: 250 }), [
          stored("I.1.1", "1", 100),
        ]);
        expect(score.rowRecall).toBeCloseTo(1 / 3);
        expect(score.rowPrecision).toBe(1);
        expect(score.missingRows.map((item) => item.gpc)).toEqual([
          "I.1.2",
          "I.4.4",
        ]);
        expect(score.totalDiffPct).toBeCloseTo(-60);
        expect(score.totalWithinTolerance).toBe(false);
      },

      "separates a right value on the wrong reference": () => {
        const score = scoreFile(
          keyFile(rows.slice(0, 2), { expectedTotal: 250 }),
          [stored("I.1.1", "1", 100), stored("I.2.2", "2", 150)],
        );
        expect(score.rowRecall).toBe(0.5);
        expect(score.classificationAccuracy).toBe(0.5);
        expect(score.unexpectedStored).toEqual([
          { gpc: "I.2.2", scope: "2", valueT: 150 },
        ]);
      },

      "flags a stored total or other-year value from the distractor list":
        () => {
          const score = scoreFile(
            keyFile(rows.slice(0, 1), {
              expectedTotal: 100,
              distractors: [
                {
                  where: "p. 7",
                  what: "sector total",
                  examples: "250",
                  numbers: [250],
                  failureMode: "Total row stored as data",
                },
              ],
            }),
            [stored("I.1.1", "1", 100), stored("I.9.9", "1", 250)],
          );
          expect(score.rowPrecision).toBe(0.5);
          expect(score.distractorsStored).toEqual([
            {
              valueT: 250,
              gpc: "I.9.9",
              what: "sector total",
              failureMode: "Total row stored as data",
            },
          ]);
        },
    }));

  it("matches wildcard, summed, notation, value-only and subsector references", () =>
    cases({
      "compares unsplit rows as a sum under a wildcard ref": () => {
        const score = scoreFile(
          keyFile(
            [
              row({
                value: 90,
                gpc: "I.1.x (all scopes)",
                scope: "",
                ambiguous: true,
              }),
            ],
            { expectedTotal: 90 },
          ),
          [stored("I.1.1", "1", 60), stored("I.1.2", "2", 30)],
        );
        expect(score.rowRecall).toBe(1);
        expect(score.rowPrecision).toBe(1);
      },

      "sums several key rows with the same ref and scope": () => {
        const score = scoreFile(
          keyFile(
            [
              row({ value: 40, gpc: "I.1.1", scope: "1", ambiguous: true }),
              row({ value: 60, gpc: "I.1.1", scope: "1", ambiguous: true }),
            ],
            { expectedTotal: 100 },
          ),
          [stored("I.1.1", "1", 100)],
        );
        expect(score.rowRecall).toBe(1);
      },

      "scores notation keys only when marked as scored": () => {
        const score = scoreFile(
          keyFile(
            [
              row({
                rowType: "Notation key",
                gpc: "I.5.1",
                notation: "NO",
                scored: true,
              }),
              row({
                rowType: "Notation key",
                gpc: "I.6.1",
                notation: "NE",
                scored: false,
              }),
            ],
            { expectedTotal: 0 },
          ),
          [stored("I.5.1", "1", 0, { notation: "no-occurrance" })],
        );
        expect(score.notationScored).toBe(1);
        expect(score.notationRecovered).toBe(1);
      },

      "matches a value-only row when the ref is not known": () => {
        const score = scoreFile(
          keyFile(
            [
              row({
                value: 75,
                gpc: "To confirm",
                scope: "1",
                ambiguous: true,
              }),
            ],
            {
              expectedTotal: 75,
            },
          ),
          [stored("V.2", "1", 75)],
        );
        expect(score.rowRecall).toBe(1);
        expect(score.classificationAccuracy).toBeNull();
      },

      "reports a subsector view that ignores the scope split": () => {
        const score = scoreFile(
          keyFile(rows.slice(0, 2), { expectedTotal: 250 }),
          [stored("I.1.1", "1", 250)],
        );
        expect(score.rowRecall).toBe(0);
        expect(score.subsectorRecall).toBe(1);
      },
      "accepts a subsector ref such as I.1 for a row the source does not split":
        () => {
          const score = scoreFile(
            keyFile(
              [row({ value: 300, gpc: "I.1 (all scopes)", ambiguous: true })],
              {
                expectedTotal: 300,
              },
            ),
            [stored("I.1.1", "1", 200), stored("I.1.2", "2", 100)],
          );
          expect(score.rowRecall).toBe(1);
          expect(score.rowPrecision).toBe(1);
          expect(score.unexpectedStored).toEqual([]);
        },

      "does not let I.1 match another subsector": () => {
        const score = scoreFile(
          keyFile([row({ value: 300, gpc: "I.1", ambiguous: true })], {
            expectedTotal: 300,
          }),
          [stored("I.2.1", "1", 300)],
        );
        expect(score.rowRecall).toBe(0);
      },
    }));

  it("skips unscored rows, matches zero rows and scores totals with exclusions", () =>
    cases({
      "skips Value rows marked as not scored": () => {
        const score = scoreFile(
          keyFile([
            row({ value: 100, gpc: "I.1.1", scope: "1" }),
            row({ value: 50, gpc: "I.4.4", scope: "1", scored: false }),
          ]),
          [stored("I.1.1", "1", 100)],
        );
        expect(score.keyValueRows).toBe(1);
        expect(score.rowRecall).toBe(1);
      },

      "scores a key with no scored Value rows on the total only": () => {
        const score = scoreFile(
          keyFile([
            row({ value: 300, gpc: "I.1.1", scope: "1", scored: false }),
          ]),
          [stored("I.1.1", "1", 300)],
        );
        expect(score.rowRecall).toBeNull();
        expect(score.totalWithinTolerance).toBe(true);
      },

      "matches a zero key row with no stored row": () => {
        const score = scoreFile(
          keyFile([
            row({ value: 100, gpc: "I.1.1", scope: "1" }),
            row({ value: 0, gpc: "I.4.1", scope: "1" }),
          ]),
          [stored("I.1.1", "1", 100), stored("I.4.1", "1", 0)],
        );
        expect(score.rowRecall).toBe(1);
        expect(score.valueAccuracy).toBe(1);
        expect(score.rowPrecision).toBe(1);
      },

      "scores the application total; GPC exclusions it misses only adjust a diagnostic":
        () => {
          // The app stores 1,100 t but flags none of the excluded references.
          const score = scoreFile(keyFile([], { expectedTotal: 100 }), [
            stored("I.1.1", "1", 100),
            stored("VI.1", "1", 1000),
          ]);
          expect(score.storedTotal).toBe(1100);
          expect(score.totalWithinTolerance).toBe(false);
          expect(score.adjustedTotal).toBe(100);
          expect(score.adjustedWithinTolerance).toBe(true);
        },

      "leaves values the app omits out of its total": () => {
        const score = scoreFile(keyFile([], { expectedTotal: 100 }), [
          stored("I.1.1", "1", 100),
          stored("I.4.4", "1", 7, { omit: true }),
        ]);
        expect(score.storedTotal).toBe(100);
        expect(score.totalWithinTolerance).toBe(true);
      },

      "recognises only the excluded references": () => {
        expect(
          ["I.4.4", "III.1.3", "III.4.3", "VI.1"].every(isGpcExcluded),
        ).toBe(true);
        expect(["I.4.3", "III.1.2", "II.1.3", "IV.1"].some(isGpcExcluded)).toBe(
          false,
        );
      },

      "scores a non-GPC file on the total only": () => {
        const score = scoreFile(
          keyFile([row({ value: 300, gpc: "I.1.x", ambiguous: true })], {
            expectedTotal: 300,
            nonGpc: true,
          }),
          [stored("I.1.1", "1", 300)],
        );
        expect(score.rowRecall).toBeNull();
        expect(score.rowPrecision).toBeNull();
        expect(score.valueAccuracy).toBeNull();
        expect(score.totalWithinTolerance).toBe(true);
        expect(score.storedTotal).toBe(300);
      },
    }));
});

describe("scoreFile review cases (CC-1124)", () => {
  it("handles parent-reference scopes, repeated values and absent zero aggregates", () =>
    cases({
      "keeps an explicit scope on a parent-reference row": () => {
        const key = keyFile(
          [row({ gpc: "I.1", scope: "1", value: 100, rowType: "Value" })],
          { expectedTotal: 100 },
        );
        const wrongScope = scoreFile(key, [stored("I.1.2", "2", 100)]);
        expect(wrongScope.rowRecall).toBe(0);
        const rightScope = scoreFile(key, [stored("I.1.1", "1", 100)]);
        expect(rightScope.rowRecall).toBe(1);
      },

      "sums across scopes when the key gives no scope": () => {
        const key = keyFile(
          [row({ gpc: "I.1", scope: "", value: 100, rowType: "Value" })],
          { expectedTotal: 100 },
        );
        const score = scoreFile(key, [
          stored("I.1.1", "1", 60),
          stored("I.1.2", "2", 40),
        ]);
        expect(score.rowRecall).toBe(1);
      },

      "does not let a repeated value lower classification accuracy": () => {
        const key = keyFile(
          [
            row({
              row: 1,
              gpc: "I.1.1",
              scope: "1",
              value: 100,
              rowType: "Value",
            }),
            row({
              row: 2,
              gpc: "I.2.1",
              scope: "1",
              value: 100,
              rowType: "Value",
            }),
          ],
          { expectedTotal: 200 },
        );
        const score = scoreFile(key, [
          stored("I.1.1", "1", 100),
          stored("I.2.1", "1", 100),
        ]);
        expect(score.rowRecall).toBe(1);
        expect(score.classificationAccuracy).toBe(1);
      },

      "counts an absent zero aggregate in both value-accuracy counters": () => {
        const key = keyFile(
          [
            row({
              row: 1,
              gpc: "I.1.1",
              scope: "1",
              value: 100,
              rowType: "Value",
            }),
            row({ row: 2, gpc: "I.2", scope: "", value: 0, rowType: "Value" }),
          ],
          { expectedTotal: 100 },
        );
        const score = scoreFile(key, [stored("I.1.1", "1", 100)]);
        expect(score.valueAccuracy).toBe(1);
      },
    }));
});

describe("scoreFile subsector-level stored rows (scorer 3)", () => {
  const unscoped = (
    gpc: string,
    valueT: number,
    extra: Partial<StoredValue> = {},
  ) => ({
    ...stored(gpc, "", valueT, extra),
    scope: null,
  });
  const wildcard = (extra: Partial<KeyRow> = {}) =>
    row({
      gpc: "I.3.x (all scopes)",
      scope: "",
      ambiguous: true,
      value: 100,
      ...extra,
    });
  const key = (rows: KeyRow[]) => keyFile(rows, { expectedTotal: 100 });

  it("matches a stored subsector row only to the key wildcard of that subsector", () =>
    cases({
      "matches a stored subsector row to the key wildcard of that subsector":
        () => {
          const score = scoreFile(key([wildcard()]), [unscoped("I.3", 100)]);
          expect(score.rowRecall).toBe(1);
          expect(score.rowPrecision).toBe(1);
          expect(score.unexpectedStored).toEqual([]);
        },

      "keeps the key scope": () => {
        const score = scoreFile(key([wildcard({ scope: "1" })]), [
          unscoped("I.3", 100),
        ]);
        expect(score.rowRecall).toBe(0);
      },

      "does not match a stored subsector row to scoped child key rows": () => {
        const score = scoreFile(
          key([
            row({ gpc: "I.3.1", scope: "1", value: 60 }),
            row({ row: 2, gpc: "I.3.2", scope: "2", value: 40 }),
          ]),
          [unscoped("I.3", 100)],
        );
        expect(score.rowRecall).toBe(0);
        expect(score.rowPrecision).toBe(0);
        expect(score.subsectorRecall).toBe(1);
      },

      "does not credit a subsector row stored with its children": () => {
        const score = scoreFile(key([wildcard()]), [
          unscoped("I.3", 100),
          stored("I.3.1", "1", 60),
        ]);
        expect(score.rowRecall).toBe(0);
      },

      "does not match another subsector": () => {
        expect(
          scoreFile(key([wildcard()]), [unscoped("I.1", 100)]).rowRecall,
        ).toBe(0);
        expect(
          scoreFile(key([wildcard()]), [unscoped("II.3", 100)]).rowRecall,
        ).toBe(0);
      },

      "leaves IV and V subsectors to exact matching": () => {
        const score = scoreFile(
          key([row({ gpc: "IV.1.x", scope: "", ambiguous: true, value: 100 })]),
          [unscoped("IV.1", 100)],
        );
        expect(score.rowRecall).toBe(0);
      },

      "recovers a notation key stored at subsector level": () => {
        const score = scoreFile(
          key([
            row({
              gpc: "I.3.x",
              rowType: "Notation key",
              notation: "NE",
              value: null,
            }),
          ]),
          [unscoped("I.3", 0, { notation: toCanonical("NE") })],
        );
        expect(score.notationScored).toBe(1);
        expect(score.notationRecovered).toBe(1);
      },
    }));

  describe("notation key scope", () => {
    const notationKey = (scope: string) =>
      key([
        row({
          gpc: "I.3.x",
          scope,
          rowType: "Notation key",
          notation: "NE",
          value: null,
        }),
      ]);
    const ne = { notation: toCanonical("NE") };
    const recovered = (scope: string, storedRows: StoredValue[]) =>
      scoreFile(notationKey(scope), storedRows).notationRecovered;

    it("recovers a key only from a row with a matching normalized scope", () =>
      cases({
        "does not recover a scoped key from an unscoped subsector row": () => {
          expect(recovered("1", [unscoped("I.3", 0, ne)])).toBe(0);
        },

        "recovers an unscoped key from an unscoped subsector row": () => {
          expect(recovered("", [unscoped("I.3", 0, ne)])).toBe(1);
        },

        "recovers a scoped key from a child row with the same scope": () => {
          expect(recovered("1", [stored("I.3.1", "1", 0, ne)])).toBe(1);
        },

        "does not recover a scoped key from a child row with another scope":
          () => {
            expect(recovered("1", [stored("I.3.1", "2", 0, ne)])).toBe(0);
          },

        "compares normalized scopes": () => {
          expect(recovered("1", [stored("I.3.1", "1.0", 0, ne)])).toBe(1);
          expect(recovered("1.0", [stored("I.3.1", " 1 ", 0, ne)])).toBe(1);
        },
      }));
  });

  it("keeps the structured profile strict and counts unscoped subsector rows", () =>
    cases({
      "keeps the structured profile strict": () => {
        const score = scoreFile(
          key([wildcard()]),
          [unscoped("I.3", 100)],
          STRUCTURED_PROFILE,
        );
        expect(score.matchedRows).toBe(0);
      },

      "counts subsector rows stored without scope, without changing the score":
        () => {
          const rows = [
            unscoped("I.3", 100),
            unscoped("II.1", 5),
            stored("I.3.1", "1", 60),
            stored("I.1", "1", 7),
          ];
          const score = scoreFile(key([wildcard()]), rows);
          expect(score.unscopedRows).toBe(2);
          expect(
            scoreFile(key([wildcard()]), rows.slice(0, 1)).unscopedRows,
          ).toBe(1);
        },

      "does not count unscoped rows for a file scored on the total only":
        () => {
          const score = scoreFile(
            keyFile([wildcard()], { expectedTotal: 100, nonGpc: true }),
            [unscoped("I.3", 100)],
          );
          expect(score.unscopedRows).toBe(0);
        },

      "matches a stored scoped subsector row to an unscoped key wildcard":
        () => {
          const score = scoreFile(key([wildcard()]), [stored("I.3", "1", 100)]);
          expect(score.rowRecall).toBe(1);
          expect(score.unscopedRows).toBe(0);
        },
    }));
});
