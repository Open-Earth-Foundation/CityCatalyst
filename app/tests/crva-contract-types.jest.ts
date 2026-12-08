import { describe, expect, it } from "@jest/globals";
import { readFileSync } from "node:fs";
import path from "node:path";

import type { components } from "@/backend/crva/contract";
import { FeatureFlags } from "@/modules/shared/feature-flags";

const OPENAPI_PATH = path.resolve(process.cwd(), "../crva/openapi.json");
const CONTRACT_PATH = path.resolve(
  process.cwd(),
  "src/backend/crva/contract.ts",
);

type SchemaNode = {
  enum?: string[];
  $ref?: string;
  properties?: Record<string, SchemaNode>;
};

describe("CRVA contract types and feature flag", () => {
  it("types the extraction run status from the generated contract", () => {
    // Checked by tsc; under jest this only compiles, see the drift test below.
    const status: components["schemas"]["ExtractionRun"]["status"] = "running";
    expect(status).toBe("running");
  });

  it("exposes the CRVA_SERVICE feature flag", () => {
    expect(Object.values(FeatureFlags)).toContain("CRVA_SERVICE");
  });

  it("contract.ts is regenerated from crva/openapi.json", () => {
    const openapi = JSON.parse(readFileSync(OPENAPI_PATH, "utf8"));
    const contract = readFileSync(CONTRACT_PATH, "utf8");
    const schemas: Record<string, SchemaNode> = openapi.components.schemas;

    for (const name of Object.keys(schemas)) {
      expect(contract).toMatch(new RegExp(`^\\s+${name}: \\{`, "m"));
    }

    let status = schemas.ExtractionRun.properties!.status;
    if (status.$ref) {
      status = schemas[status.$ref.split("/").pop() as string];
    }
    const literals = status.enum ?? [];
    expect(literals.length).toBeGreaterThan(0);
    for (const literal of literals) {
      expect(contract).toContain(`"${literal}"`);
    }
  });
});
