/**
 * Unit tests for the city-switch module-preservation logic (CC-742).
 */
import { describe, expect, it } from "@jest/globals";
import { Modules } from "@/util/constants";
import {
  getActiveModuleSegment,
  resolveCitySwitchPath,
} from "@/util/module-navigation";
import type { ModuleAttributes } from "@/models/Module";

function makeModule(
  id: string,
  url: string,
  name = { en: "Module" },
): ModuleAttributes {
  return {
    id,
    url,
    name,
    stage: "assess-&-analyze",
    type: "OEF",
    status: "active",
    author: "OEF",
  };
}

const modules: ModuleAttributes[] = [
  makeModule(Modules.GHGI.id, "/GHGI", { en: "GHG Inventories" }),
  makeModule(Modules.HIAP.id, "/HIAP", { en: "Actions & Plans" }),
  makeModule(Modules.MEED.id, "/MEED", { en: "Actions & Plans v2" }),
];

describe("getActiveModuleSegment", () => {
  it("returns null for a pathname with no recognized module", async () => {
    expect(getActiveModuleSegment("/en/cities/city-a", modules)).toBeNull();
  });

  it("returns null for a null pathname", async () => {
    expect(getActiveModuleSegment(null, modules)).toBeNull();
  });

  it("detects GHGI from the module's url", async () => {
    expect(
      getActiveModuleSegment("/en/cities/city-a/GHGI/inventory-1", modules)
        ?.segment,
    ).toBe("GHGI");
  });

  it("detects HIAP from the module's url", async () => {
    expect(
      getActiveModuleSegment("/en/cities/city-a/HIAP/inventory-1", modules)
        ?.segment,
    ).toBe("HIAP");
  });

  it("detects dashboard even though it has no module row", async () => {
    expect(
      getActiveModuleSegment("/en/cities/city-a/dashboard", modules)?.segment,
    ).toBe("dashboard");
  });

  it("ignores modules whose url points to an external tool", async () => {
    const withExternal = [
      ...modules,
      makeModule("external-1", "https://example.replit.app"),
    ];
    expect(
      getActiveModuleSegment("/en/cities/city-a/external-1/foo", withExternal),
    ).toBeNull();
  });
});

describe("resolveCitySwitchPath", () => {
  const lng = "en";
  const newCityId = "city-b";
  const switchFrom = (pathname: string, availableIds: string[] = []) =>
    resolveCitySwitchPath({
      pathname,
      lng,
      newCityId,
      modules,
      availableModuleIds: new Set(availableIds),
    });

  it("falls back to the Journey Navigator when there's no active module", async () => {
    expect(switchFrom("/en/cities/city-a")).toEqual({
      path: "/en/cities/city-b",
    });
  });

  it("preserves the dashboard route since it isn't access-gated", async () => {
    expect(switchFrom("/en/cities/city-a/dashboard")).toEqual({
      path: "/en/cities/city-b/dashboard",
    });
  });

  it("preserves the module route when the new city's project has access", async () => {
    expect(
      switchFrom("/en/cities/city-a/GHGI/inventory-1", [Modules.GHGI.id]),
    ).toEqual({ path: "/en/cities/city-b/GHGI" });
  });

  it("falls back to the Journey Navigator and flags the blocked module when access is missing", async () => {
    expect(
      switchFrom("/en/cities/city-a/HIAP/inventory-1", [Modules.GHGI.id]),
    ).toEqual({
      path: "/en/cities/city-b",
      blockedModuleId: Modules.HIAP.id,
    });
  });

  it("preserves the MEED route when the new city's project has access", async () => {
    expect(
      switchFrom("/en/cities/city-a/MEED/inventory-1", [Modules.MEED.id]),
    ).toEqual({ path: "/en/cities/city-b/MEED" });
  });
});
