import { describe, it } from "@jest/globals";

import {
  expectConvention,
  listFiles,
  readFile,
  stripComments,
  violationMap,
} from "./helpers";

const TEST_FILE = "tests/conventions/model-associations.agent.ts";
const INIT_MODELS = "src/models/init-models.ts";

const registrations = [INIT_MODELS, ...listFiles("src/modules/*/models.ts")];
const initModels = registrations
  .map((file) => stripComments(readFile(file)))
  .join("\n");

// hasMany is left out: only about half of its aliases have a matching declare.
const CHECKED_KINDS = ["belongsTo", "hasOne", "belongsToMany"] as const;

/** Local model variable in initModels -> model file, via `const X = _X.initModel(...)` and its import. */
function modelFilesByLocalName(): Map<string, string> {
  const moduleByImport = new Map<string, string>();
  const importRe =
    /import\s*\{([^}]*)\}\s*from\s*["'](?:\.\/|@\/models\/)([^"']+)["']/g;
  for (const m of initModels.matchAll(importRe)) {
    for (const part of m[1].split(",")) {
      const [imported, local = imported] = part.trim().split(/\s+as\s+/);
      if (imported) moduleByImport.set(local.trim(), m[2]);
    }
  }
  const files = new Map<string, string>();
  for (const m of initModels.matchAll(
    /const\s+(\w+)\s*=\s*(\w+)\.initModel\(/g,
  )) {
    const moduleName = moduleByImport.get(m[2]);
    if (moduleName) files.set(m[1], `src/models/${moduleName}.ts`);
  }
  return files;
}

interface Association {
  source: string;
  kind: string;
  target: string;
  alias: string | null;
}

/** Every `<Source>.<kind>(<Target>, { ... })` call, with multi-line options. */
function associations(): Association[] {
  const re = /\b(\w+)\.(belongsTo|hasOne|hasMany|belongsToMany)\(\s*(\w+)\s*,/g;
  const found: Association[] = [];
  for (const m of initModels.matchAll(re)) {
    let i = m.index + m[0].length;
    const start = i;
    for (let depth = 1; depth > 0 && i < initModels.length; i++) {
      if (initModels[i] === "(") depth++;
      else if (initModels[i] === ")") depth--;
    }
    const options = initModels.slice(start, i - 1);
    found.push({
      source: m[1],
      kind: m[2],
      target: m[3],
      alias: options.match(/\bas\s*:\s*["']([^"']+)["']/)?.[1] ?? null,
    });
  }
  return found;
}

function declaresProperty(source: string, name: string): boolean {
  return new RegExp(
    `(?:\\bdeclare\\s+${name}\\s*[?!]?\\s*:|\\b${name}\\s*[!?]\\s*:)`,
  ).test(source);
}

/** Names the model declares with the target class as their type, to hint at the intended alias. */
function propertiesTyped(source: string, target: string): string[] {
  const re = new RegExp(
    `\\bdeclare\\s+(\\w+)\\s*[?!]?\\s*:\\s*${target}\\b(?!\\w)`,
    "g",
  );
  return [...source.matchAll(re)].map((m) => m[1]);
}

// Predates this check; must only shrink. Each is an alias with no matching
// declare on the source model: either the alias is wrong (UserFile/User are
// swapped) or the model never declared the association property.
const ALIAS_MISMATCH_BASELINE = [
  "ActionPlan.belongsTo(HighImpactActionRankedModel) as highImpactActionRanked",
  "CityInvite.belongsTo(City) as cityInvites",
  "DataSource.belongsToMany(FormulaInput) as formulaInputIdFormulaInputs",
  "EmissionsFactor.belongsTo(Methodology) as emissionsFactorMethodology",
  "FormulaInput.belongsTo(Methodology) as formulaValueMethodology",
  "HighImpactActionRankedModel.belongsTo(HighImpactActionRankingModel) as highImpactActionRanking",
  "IngestItem.belongsTo(City) as targetCity",
  "IngestItem.belongsTo(IngestDocument) as document",
  "IngestItem.belongsTo(Inventory) as targetInventory",
  "Inventory.hasOne(ImportedInventoryFile) as importedInventoryFile",
  "InventoryValue.belongsTo(SubCategory) as subCategory",
  "MeedActionRanked.belongsTo(MeedRanking) as meedRanking",
  "MeedActionRemoved.belongsTo(MeedRanking) as meedRanking",
  "OrganizationInvite.belongsTo(Organization) as organizationInvites",
  "ProjectAdmin.belongsTo(User) as user",
  "ProjectModules.belongsTo(Module) as module",
  "ProjectModules.belongsTo(Project) as project",
  "UnrankedActionSelectionModel.belongsTo(Inventory) as inventory",
  "User.belongsTo(City) as defaultCity",
  "User.hasOne(OrganizationAdmin) as organizationAdmin",
  "UserFile.belongsTo(User) as userFiles",
];

describe("model association conventions (src/models/init-models.ts)", () => {
  const files = modelFilesByLocalName();
  const all = associations();

  it("finds the associations and their model files", () => {
    if (all.length < 150) {
      throw new Error(
        `Expected over 150 associations in ${INIT_MODELS}, found ${all.length}.`,
      );
    }
    const unresolved = [...new Set(all.map((a) => a.source))].filter(
      (s) => !files.has(s),
    );
    if (unresolved.length > 0) {
      throw new Error(
        `Could not map these models in ${INIT_MODELS} to a file under src/models: ${unresolved.join(", ")}`,
      );
    }
  });

  it("uses association aliases that the source model declares", () => {
    const sources = new Map<string, string>();
    const sourceOf = (local: string) => {
      const file = files.get(local)!;
      if (!sources.has(file)) sources.set(file, stripComments(readFile(file)));
      return { file, text: sources.get(file)! };
    };

    expectConvention({
      rule: "association-alias-matches-model-declare",
      fix: `Make the alias in ${INIT_MODELS} and the declared property in the source model file agree: the \`as: "<alias>"\` of <Source>.<kind>(<Target>, ...) must equal a \`declare <alias>: <Target>\` (plus its get/set mixins) in the <Source> model file. Rename whichever side is wrong and update the \`include: [{ as: ... }]\` call sites that use it.`,
      violations: violationMap(
        all.flatMap((a): [string, string][] => {
          if (!(CHECKED_KINDS as readonly string[]).includes(a.kind)) return [];
          const key = `${a.source}.${a.kind}(${a.target}) as ${a.alias}`;
          if (!files.has(a.source)) return [];
          const { file, text } = sourceOf(a.source);
          if (a.alias === null) return [[key, "no `as` alias"]];
          if (declaresProperty(text, a.alias)) return [];
          const typed = propertiesTyped(text, a.target);
          return [
            [
              key,
              typed.length > 0
                ? `${file} declares ${typed.join(", ")} instead`
                : `${file} declares no ${a.alias}`,
            ],
          ];
        }),
      ),
      baseline: ALIAS_MISMATCH_BASELINE,
      baselineName: "ALIAS_MISMATCH_BASELINE",
      testFile: TEST_FILE,
    });
  });
});
