import { describe, expect, it } from "@jest/globals";

import type { components } from "@/backend/crva/contract";
import { FeatureFlags } from "@/modules/shared/feature-flags";

describe("CRVA contract types and feature flag", () => {
  it("types the extraction run status from the generated contract", () => {
    const status: components["schemas"]["ExtractionRun"]["status"] = "running";
    expect(status).toBe("running");
  });

  it("exposes the CRVA_SERVICE feature flag", () => {
    expect(Object.values(FeatureFlags)).toContain("CRVA_SERVICE");
  });
});
