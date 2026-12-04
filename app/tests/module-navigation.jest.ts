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
import { cases } from "./helpers/cases";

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
  it("detects the active module segment from the pathname", () =>
    cases({
      "returns null for a pathname with no recognized module": async () => {
        expect(getActiveModuleSegment("/en/cities/city-a", modules)).toBeNull();
      },
      "returns null for a null pathname": async () => {
        expect(getActiveModuleSegment(null, modules)).toBeNull();
      },
      "detects GHGI from the module's url": async () => {
        expect(
          getActiveModuleSegment("/en/cities/city-a/GHGI/inventory-1", modules)
            ?.segment,
        ).toBe("GHGI");
      },
      "detects HIAP from the module's url": async () => {
        expect(
          getActiveModuleSegment("/en/cities/city-a/HIAP/inventory-1", modules)
            ?.segment,
        ).toBe("HIAP");
      },
      "detects dashboard even though it has no module row": async () => {
        expect(
          getActiveModuleSegment("/en/cities/city-a/dashboard", modules)
            ?.segment,
        ).toBe("dashboard");
      },
      "ignores modules whose url points to an external tool": async () => {
        const withExternal = [
          ...modules,
          makeModule("external-1", "https://example.replit.app"),
        ];
        expect(
          getActiveModuleSegment(
            "/en/cities/city-a/external-1/foo",
            withExternal,
          ),
        ).toBeNull();
      },
    }));
});

describe("resolveCitySwitchPath", () => {
  const lng = "en";
  const newCityId = "city-b";

  it("resolves the city switch path by module access", () =>
    cases({
      "falls back to the Journey Navigator when there's no active module":
        async () => {
          const result = resolveCitySwitchPath({
            pathname: "/en/cities/city-a",
            lng,
            newCityId,
            modules,
            availableModuleIds: new Set(),
          });
          expect(result).toEqual({ path: "/en/cities/city-b" });
        },
      "preserves the dashboard route since it isn't access-gated": async () => {
        const result = resolveCitySwitchPath({
          pathname: "/en/cities/city-a/dashboard",
          lng,
          newCityId,
          modules,
          availableModuleIds: new Set(),
        });
        expect(result).toEqual({ path: "/en/cities/city-b/dashboard" });
      },
      "preserves the module route when the new city's project has access":
        async () => {
          const result = resolveCitySwitchPath({
            pathname: "/en/cities/city-a/GHGI/inventory-1",
            lng,
            newCityId,
            modules,
            availableModuleIds: new Set([Modules.GHGI.id]),
          });
          expect(result).toEqual({ path: "/en/cities/city-b/GHGI" });
        },
      "falls back to the Journey Navigator and flags the blocked module when access is missing":
        async () => {
          const result = resolveCitySwitchPath({
            pathname: "/en/cities/city-a/HIAP/inventory-1",
            lng,
            newCityId,
            modules,
            availableModuleIds: new Set([Modules.GHGI.id]),
          });
          expect(result).toEqual({
            path: "/en/cities/city-b",
            blockedModuleId: Modules.HIAP.id,
          });
        },
      "preserves the MEED route when the new city's project has access":
        async () => {
          const result = resolveCitySwitchPath({
            pathname: "/en/cities/city-a/MEED/inventory-1",
            lng,
            newCityId,
            modules,
            availableModuleIds: new Set([Modules.MEED.id]),
          });
          expect(result).toEqual({ path: "/en/cities/city-b/MEED" });
        },
    }));
});
