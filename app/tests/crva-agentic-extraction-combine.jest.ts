import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "@jest/globals";
import { cases } from "./helpers/cases";
import type {
  CrvaDraftBundle,
  CrvaDraftValue,
} from "@/backend/ingest/plugins/ccra/draft-schema";
import {
  runsTableMarkdown,
  type RunStats,
} from "../scripts/crva-eval/run-adapter";
import { runPlan } from "../scripts/crva-agentic-extraction/run-agentic-refs";
import {
  clusterValues,
  combineRuns,
  sameValue,
  unionValues,
  valueKey,
  voteValues,
} from "../scripts/crva-agentic-extraction/combine";

const v = (
  fieldId: string,
  value: unknown,
  quote = "una cita del informe",
): CrvaDraftValue =>
  ({
    fieldId,
    value,
    source: { file: "r.pdf", page: 1, quote },
    origin: "ai_draft",
    confirmed: false,
  }) as CrvaDraftValue;

const c12 = (
  hazard: string,
  sector: string,
  description: string,
  quote?: string,
) => v("C1.2a", { hazard, sector, description }, quote);

describe("valueKey", () => {
  it("uses the field's identifying parts", () => {
    expect(
      valueKey(v("A1.2a", { name: "Balay, M. — El Río", year: 1961 })),
    ).toBe("balay m el rio");
    expect(valueKey(c12("Olas de calor", "Energía eléctrica", "Cortes"))).toBe(
      "olas de calor energia electrica",
    );
    expect(
      valueKey(
        v("E1.1a", {
          title: "Olas de calor × Población",
          description: "x",
          hazards: [],
          affected: [],
        }),
      ),
    ).toBe("olas de calor poblacion");
    expect(valueKey(v("A1.1", "Límites administrativos de CABA"))).toBe(
      "limites administrativos de caba",
    );
  });
});

describe("sameValue", () => {
  it("matches values of one field by hazard, sector and year", () =>
    cases({
      "matches the same hazard × sector worded slightly differently": () => {
        expect(
          sameValue(
            c12(
              "Olas de calor",
              "Energía eléctrica y telecomunicaciones",
              "Cortes de energía en 2013",
            ),
            c12(
              "Ola de calor",
              "Energía eléctrica",
              "Cortes en el suministro de energía en 2013",
            ),
          ),
        ).toBe(true);
      },
      "keeps different sectors of one hazard apart": () => {
        expect(
          sameValue(
            c12("Olas de calor", "Población", "Mortalidad"),
            c12("Olas de calor", "Energía eléctrica", "Cortes"),
          ),
        ).toBe(false);
      },
      "needs the same year for A1.2a": () => {
        const a = v("A1.2a", { name: "INDEC — Censo Nacional", year: 2010 });
        const b = v("A1.2a", { name: "INDEC — Censo Nacional", year: 2001 });
        expect(sameValue(a, b)).toBe(false);
        expect(
          sameValue(
            a,
            v("A1.2a", { name: "INDEC — Censo Nacional", year: 2010 }),
          ),
        ).toBe(true);
      },
      "never matches across fields": () => {
        expect(
          sameValue(
            v("A1.1", "Límites de CABA"),
            v("A2.1a", "Límites de CABA"),
          ),
        ).toBe(false);
      },
    }));
});

describe("clusterValues", () => {
  it("groups matching values across runs, never two from the same run", () => {
    const runs = [
      [
        c12("Olas de calor", "Energía", "Cortes A"),
        c12("Olas de calor", "Energía", "Cortes B"),
      ],
      [c12("Olas de calor", "Energía", "Cortes C")],
      [],
    ];
    const clusters = clusterValues(runs);
    expect(clusters.map((c) => c.runs.sort())).toEqual([[0, 1], [0]]);
  });
});

describe("voteValues", () => {
  const sharedHazardWords: Array<[string, object, object]> = [
    ["C1.2a", { sector: "electricity" }, { sector: "transport" }],
    ["C1.1a", { group: "children" }, { group: "elderly" }],
  ];
  // One or two tokens per part: Jaccard 0.6 alone would need identical token sets.
  const addedQualifiers: Array<[string, object, object]> = [
    ["C1.2a", { sector: "Salud" }, { sector: "Salud pública" }],
    ["C1.1a", { group: "Niños" }, { group: "Niños y niñas" }],
  ];

  it("decides which similar values count as agreement", () =>
    cases([
      [
        "keeps the exact majority when a different reference has a longer quote",
        () => {
          const earlierValue = {
            name: "City Climate Risk Assessment 2020",
            year: null,
          };
          const earlier = v("A1.2a", earlierValue, "The 2020 assessment");
          const secondVote = v("A1.2a", { ...earlierValue }, "2020 assessment");
          const later = v(
            "A1.2a",
            { name: "City Climate Risk Assessment 2050", year: null },
            "A much longer citation for the separate 2050 assessment",
          );
          expect(voteValues([[earlier], [secondVote], [later]], 2)).toEqual([
            earlier,
          ]);
        },
      ],
      [
        "keeps each reference when all runs contain the same similar titles",
        () => {
          const references = () => [
            v(
              "A1.2a",
              { name: "City Climate Risk Assessment 2020", year: null },
              "short quote",
            ),
            v(
              "A1.2a",
              { name: "City Climate Risk Assessment 2050", year: null },
              "a longer quote from a different reference",
            ),
          ];
          const [earlier, later] = references();
          expect(
            voteValues([references(), references(), references()], 2),
          ).toEqual([later, earlier]);
          expect(unionValues([references(), references().reverse()])).toEqual([
            earlier,
            later,
          ]);
        },
      ],
      ...sharedHazardWords.map(
        ([field, a, b]) =>
          [
            `does not count shared hazard words as agreement in ${field}`,
            () => {
              const hazard = "extreme heat events";
              const description = "Impacts documented in the climate report";
              expect(
                voteValues(
                  [
                    [v(field, { hazard, description, ...a })],
                    [
                      v(
                        field,
                        { hazard, description, ...b },
                        "a much longer quote from the same report",
                      ),
                    ],
                    [],
                  ],
                  2,
                ),
              ).toEqual([]);
            },
          ] as const,
      ),
      ...addedQualifiers.map(
        ([field, a, b]) =>
          [
            `counts an added qualifier on the affected part as agreement in ${field}`,
            () => {
              const hazard = "Olas de calor";
              const description = "Impactos documentados";
              const longer = v(
                field,
                { hazard, description, ...b },
                "una cita mucho más larga del mismo informe",
              );
              expect(
                voteValues(
                  [[v(field, { hazard, description, ...a })], [longer], []],
                  2,
                ),
              ).toEqual([longer]);
            },
          ] as const,
      ),
      [
        "does not count a qualified hazard as agreement for the same sector",
        () => {
          expect(
            voteValues(
              [
                [c12("Inundaciones", "Transporte", "Cortes de vías")],
                [c12("Inundaciones costeras", "Transporte", "Cortes de vías")],
                [],
              ],
              2,
            ),
          ).toEqual([]);
        },
      ],
    ]));

  const runs = [
    [
      c12("Olas de calor", "Energía", "Cortes", "cita corta aqui"),
      c12("Sequías", "Alimentos", "Precio"),
    ],
    [
      c12(
        "Olas de calor",
        "Energía",
        "Cortes",
        "una cita bastante mas larga del informe",
      ),
    ],
    [c12("Inundaciones", "Vialidad", "Calles")],
  ];

  it("keeps the longest supported quote and unions every value once", () =>
    cases({
      "keeps values found in at least 2 runs, with the longest quote": () => {
        const kept = voteValues(runs, 2);
        expect(kept).toHaveLength(1);
        expect(kept[0].source.quote).toBe(
          "una cita bastante mas larga del informe",
        );
      },
      "uses the longest quote among values with direct support for the quorum":
        () => {
          const first = c12("heavy winter rainfall", "transport", "High water");
          const middle = c12(
            "heavy winter rainfall flooding",
            "transport",
            "High water",
          );
          const last = c12(
            "winter rainfall flooding",
            "transport",
            "High water",
            "a much longer quote from the same report about high water and transport",
          );
          const runs = [[first], [middle], [last], [], []];
          expect(voteValues(runs, 3)).toEqual([middle]);
          expect(voteValues([[first], [last], [middle], [], []], 3)).toEqual([
            middle,
          ]);
          expect(voteValues([[first, last], [middle], []], 2)).toEqual([last]);
          expect(unionValues(runs)).toEqual([last]);
        },
      "unions every value once": () => {
        expect(unionValues(runs)).toHaveLength(3);
      },
    }));
});

// Vote 2/3 default (2026-11-20): the runner plans N runs and a combiner.
describe("runPlan", () => {
  it("plans the run count and combiner from the flags", () =>
    cases({
      "defaults to 3 runs combined by vote": () => {
        expect(runPlan([])).toEqual({ runs: 3, combine: "vote" });
      },
      "gives one uncombined run with --runs 1": () => {
        expect(runPlan(["--runs", "1"])).toEqual({ runs: 1, combine: "none" });
      },
      "allows union of 2 or 3 runs for experiments": () => {
        expect(runPlan(["--runs", "2", "--combine", "union"])).toEqual({
          runs: 2,
          combine: "union",
        });
        expect(runPlan(["--combine", "union"])).toEqual({
          runs: 3,
          combine: "union",
        });
      },
      "rejects plans that do not make sense": () => {
        expect(() => runPlan(["--runs", "2"])).toThrow(
          /vote needs at least 3 runs/,
        );
        expect(() => runPlan(["--runs", "1", "--combine", "vote"])).toThrow(
          /--runs 1/,
        );
        expect(() => runPlan(["--runs", "0"])).toThrow(/--runs/);
        expect(() => runPlan(["--combine", "majority"])).toThrow(/--combine/);
        expect(() => runPlan(["--groups", "--runs", "3"])).toThrow(/--groups/);
        expect(runPlan(["--groups"])).toEqual({ runs: 1, combine: "none" });
      },
    }));
});

describe("combineRuns", () => {
  const bundle = (values: CrvaDraftValue[]) =>
    ({
      file: "r.pdf",
      pageCount: 2,
      ocrModel: "m",
      extractionModel: "x",
      values,
      uncoveredFields: [],
      figures: [],
      dropped: [],
    }) as CrvaDraftBundle;
  const stats = (promptTokens: number, minutes: number) =>
    ({
      run: 1,
      status: "ok",
      minutes,
      parts: 1,
      retries: 0,
      ocrPages: 0,
      promptTokens,
      completionTokens: 10,
      cachedInputTokens: 0,
      llmCalls: 1,
      nonStopFinishes: 0,
      modelTurns: 1,
      valuesKept: 1,
      valuesDropped: 0,
      droppedByReason: {},
      fieldsWithValue: 1,
      figures: 0,
      warnings: 0,
    }) as RunStats;
  const heat = c12("Olas de calor", "Energía", "Cortes");
  const drought = c12("Sequías", "Alimentos", "Precio");

  it(
    "rejects a duplicate run or a different report in the offline vote",
    () =>
      cases(
        ["duplicate run", "different report"].map(
          (problem) =>
            [
              `rejects a ${problem} in the offline vote`,
              async () => {
                const dir = await mkdtemp(
                  path.join(os.tmpdir(), "crva-combine-"),
                );
                try {
                  const first = path.join(dir, "run-1.json");
                  const second = path.join(dir, "run-2.json");
                  const data = {
                    bundle: bundle([heat]),
                    stats: stats(100, 10),
                  };
                  await writeFile(first, JSON.stringify(data));
                  await writeFile(
                    second,
                    JSON.stringify({
                      ...data,
                      bundle: { ...data.bundle, file: "other.pdf" },
                    }),
                  );
                  const result = spawnSync(
                    process.execPath,
                    [
                      "--import",
                      "tsx",
                      "scripts/crva-agentic-extraction/combine.ts",
                      "--mode",
                      "vote",
                      "--out",
                      path.join(dir, "combined.json"),
                      first,
                      problem === "duplicate run" ? first : second,
                    ],
                    { encoding: "utf8", timeout: 10_000 },
                  );
                  expect(result.status).toBe(1);
                  expect(result.stderr).toMatch(
                    problem === "duplicate run"
                      ? /distinct run files/
                      : /same report/,
                  );
                } finally {
                  await rm(dir, { recursive: true, force: true });
                }
              },
            ] as const,
        ),
      ),
    30_000,
  );

  it("votes, unions and counts completed jobs and costs", () =>
    cases({
      "votes 2 of 3 and sums the runs' tokens": () => {
        const out = combineRuns({
          bundles: [bundle([heat, drought]), bundle([heat]), bundle([])],
          stats: [stats(100, 10), stats(200, 12), stats(300, 11)],
          mode: "vote",
        });
        expect(out.bundle.values).toHaveLength(1);
        expect(out.bundle.uncoveredFields).not.toContain("C1.2a");
        expect(out.stats).toMatchObject({
          promptTokens: 600,
          minutes: 12,
          valuesKept: 1,
          extractionJobs: { completed: 3, expected: 3 },
        });
        expect(out.valuesPerRun).toEqual([2, 1, 0]);
      },
      "requires 3 votes from five planned jobs even when only three complete":
        () => {
          const failed = { ...stats(100, 10), status: "failed" as const };
          const ok = stats(100, 10);
          const out = combineRuns({
            bundles: [
              bundle([heat, drought]),
              bundle([heat, drought]),
              bundle([heat]),
              bundle([drought]),
              bundle([drought]),
            ],
            stats: [ok, ok, ok, failed, failed],
            mode: "vote",
          });
          expect(out.bundle.values).toEqual([heat]);
          expect(out.stats).toMatchObject({
            status: "ok",
            extractionJobs: { completed: 3, expected: 5 },
          });
        },
      "unions every value once": () => {
        const out = combineRuns({
          bundles: [bundle([heat, drought]), bundle([heat])],
          stats: [stats(100, 10), stats(200, 12)],
          mode: "union",
        });
        expect(out.bundle.values).toHaveLength(2);
      },
      "measures validation drops before voting removes or merges values":
        () => {
          const out = combineRuns({
            bundles: [bundle([heat, drought]), bundle([heat]), bundle([])],
            stats: [
              {
                ...stats(100, 10),
                valuesKept: 2,
                valuesDropped: 1,
                droppedByReason: { quote_mismatch: 1 },
              },
              stats(200, 12),
              {
                ...stats(300, 11),
                valuesKept: 0,
                valuesDropped: 1,
                droppedByReason: { invalid_value: 1 },
              },
            ],
            mode: "vote",
          });
          expect(out.bundle.values).toEqual([heat]);
          expect(out.stats).toMatchObject({
            valuesKept: 1,
            valuesDropped: 2,
            droppedByReason: { quote_mismatch: 1, invalid_value: 1 },
          });
          expect(runsTableMarkdown([out.stats])).toContain(
            "| Dropped share | 40.0% |",
          );
        },
      "counts only completed jobs in a vote, retaining failed-job costs":
        () => {
          const out = combineRuns({
            bundles: [
              bundle([drought]),
              bundle([heat, drought]),
              bundle([heat]),
            ],
            stats: [
              { ...stats(100, 10), status: "failed", error: "repair failed" },
              stats(200, 12),
              stats(300, 11),
            ],
            mode: "vote",
          });
          expect(out.bundle.values).toEqual([heat]);
          expect(out.stats).toMatchObject({
            status: "ok",
            extractionJobs: { completed: 2, expected: 3 },
            promptTokens: 600,
          });
          expect(out.stats.error).toBeUndefined();
        },
      "marks a vote with only one completed job as failed": () => {
        const failed = { ...stats(100, 10), status: "failed" as const };
        const out = combineRuns({
          bundles: [bundle([heat]), bundle([heat]), bundle([heat])],
          stats: [stats(200, 12), failed, failed],
          mode: "vote",
        });
        expect(out.bundle.values).toEqual([]);
        expect(out.stats).toMatchObject({
          status: "failed",
          extractionJobs: { completed: 1, expected: 3 },
        });
      },
    }));
});
