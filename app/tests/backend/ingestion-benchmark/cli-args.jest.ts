import { describe, expect, it } from "@jest/globals";
import { parseArgs } from "../../../scripts/pdf-benchmark/args";

describe("parseArgs", () => {
  it("uses 3 runs and the default config path", () => {
    const options = parseArgs(["--cases", "C-004"]);
    expect(options.runs).toBe(3);
    expect(options.configPath).toBe("benchmarks/pdf/config.local.json");
    expect(options).toMatchObject({
      cases: "C-004",
      eligible: false,
      list: false,
      dryRun: false,
      updateBaseline: false,
      noMlflow: false,
    });
  });

  it("parses --runs", () => {
    expect(parseArgs(["--cases", "C-004", "--runs", "2"]).runs).toBe(2);
  });

  it("parses --set and the boolean flags", () => {
    const options = parseArgs([
      "--set",
      "held-out",
      "--eligible",
      "--dry-run",
      "--no-mlflow",
      "--config",
      "x.json",
    ]);
    expect(options).toMatchObject({
      set: "held-out",
      eligible: true,
      dryRun: true,
      noMlflow: true,
      configPath: "x.json",
    });
  });

  it("parses --set worst-cases", () => {
    expect(parseArgs(["--set", "worst-cases"]).set).toBe("worst-cases");
  });

  it("rejects an unknown flag", () => {
    expect(() => parseArgs(["--bogus"])).toThrow(/Unknown flag: --bogus/);
  });

  it("rejects an unknown block and a bad run count", () => {
    expect(() => parseArgs(["--set", "nope"])).toThrow(/--set/);
    expect(() => parseArgs(["--cases", "C-004", "--runs", "0"])).toThrow(
      /--runs/,
    );
  });

  it("rejects a flag without its value", () => {
    expect(() => parseArgs(["--cases"])).toThrow(/needs a value/);
  });

  it("refuses to update the baseline from exploratory runs", () => {
    expect(() =>
      parseArgs(["--cases", "C-004", "--runs", "2", "--update-baseline"]),
    ).toThrow("exploratory runs cannot update the baseline");
    expect(
      parseArgs(["--cases", "C-004", "--update-baseline"]).updateBaseline,
    ).toBe(true);
  });
});

describe("parseArgs --rescore", () => {
  it("takes the results file and needs no selection", () => {
    const options = parseArgs(["--rescore", "runs/x/results.json"]);
    expect(options.rescore).toBe("runs/x/results.json");
    expect(parseArgs(["--cases", "C-004"]).rescore).toBeUndefined();
  });

  it("needs a value and never updates the baseline", () => {
    expect(() => parseArgs(["--rescore"])).toThrow(/needs a value/);
    expect(() =>
      parseArgs(["--rescore", "results.json", "--update-baseline"]),
    ).toThrow("a rescore cannot update the baseline");
  });
});

describe("parseArgs --all", () => {
  it("parses --all", () => {
    expect(parseArgs(["--all"]).all).toBe(true);
    expect(parseArgs(["--cases", "C-004"]).all).toBe(false);
  });
});

describe("parseArgs --pipeline", () => {
  it("parses --pipeline precomputed with --rows-dir", () => {
    expect(
      parseArgs([
        "--cases",
        "C-015",
        "--pipeline",
        "precomputed",
        "--rows-dir",
        "/x",
      ]),
    ).toMatchObject({ pipeline: "precomputed", rowsDir: "/x" });
  });

  it("rejects an unknown pipeline", () => {
    expect(() => parseArgs(["--pipeline", "reducto"])).toThrow(
      "--pipeline must be precomputed",
    );
  });

  it("rejects --rows-dir without --pipeline precomputed", () => {
    expect(() => parseArgs(["--rows-dir", "/x"])).toThrow(
      "--rows-dir needs --pipeline precomputed",
    );
  });

  it("needs --rows-dir", () => {
    expect(() => parseArgs(["--pipeline", "precomputed"])).toThrow(
      "--pipeline precomputed needs --rows-dir",
    );
  });

  it("cannot update the baseline", () => {
    expect(() =>
      parseArgs([
        "--pipeline",
        "precomputed",
        "--rows-dir",
        "/x",
        "--update-baseline",
      ]),
    ).toThrow("--update-baseline cannot be used with --pipeline");
  });
});
