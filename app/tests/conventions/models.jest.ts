import { describe, it } from "@jest/globals";

import {
  expectConvention,
  listFiles,
  readFile,
  stripComments,
  violationMap,
} from "./helpers";

const TEST_FILE = "tests/conventions/models.jest.ts";
const INIT_MODELS = "src/models/init-models.ts";

const initModels = stripComments(readFile(INIT_MODELS));

/** Local name under which `className` from `./<module>` is imported, if any. */
function importedAs(moduleName: string, className: string): string | null {
  const re = new RegExp(
    `import\\s*\\{([^}]*)\\}\\s*from\\s*["'](?:\\./|@/models/)${moduleName}["']`,
    "g",
  );
  for (const m of initModels.matchAll(re)) {
    for (const part of m[1].split(",")) {
      const [imported, local = imported] = part.trim().split(/\s+as\s+/);
      if (imported?.trim() === className) return local.trim();
    }
  }
  return null;
}

const modelFiles = listFiles("src/models/**/*.ts").filter(
  (f) => f !== INIT_MODELS && /static\s+initModel\b/.test(readFile(f)),
);

// Predates this check; must not grow. DataSource.ts is unused: DataSourceI18n is
// registered under the DataSource name instead.
const UNREGISTERED_MODEL_BASELINE = ["src/models/DataSource.ts"];

describe("model conventions (src/models)", () => {
  it("finds the model classes", () => {
    if (modelFiles.length < 50) {
      throw new Error(
        `Expected over 50 model files, found ${modelFiles.length}.`,
      );
    }
  });

  it("imports and initialises every model in init-models.ts", () => {
    expectConvention({
      rule: "model-registered-in-init-models",
      fix: `In ${INIT_MODELS}, import the model class (and its Attributes/CreationAttributes types), call <Model>.initModel(sequelize) inside initModels, add its associations and include it in the returned object.`,
      violations: violationMap(
        modelFiles.flatMap((file): [string, string][] => {
          const className = readFile(file).match(
            /export\s+class\s+([A-Za-z0-9_]+)[\s\S]*?static\s+initModel\b/,
          )?.[1];
          if (!className)
            return [[file, "no exported class declares initModel"]];
          const moduleName = file
            .slice("src/models/".length)
            .replace(/\.ts$/, "");
          const local = importedAs(moduleName, className);
          if (!local) return [[file, `${className} is not imported`]];
          if (!new RegExp(`\\b${local}\\.initModel\\(`).test(initModels)) {
            return [[file, `${local}.initModel(sequelize) is never called`]];
          }
          return [];
        }),
      ),
      baseline: UNREGISTERED_MODEL_BASELINE,
      baselineName: "UNREGISTERED_MODEL_BASELINE",
      testFile: TEST_FILE,
    });
  });
});
