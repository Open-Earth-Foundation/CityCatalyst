import { describe, expect, it } from "@jest/globals";
import {
  stationaryEnergyScopeIdentity,
  stationaryEnergyScopeMatchesTarget,
} from "@/backend/agentic/ghgi/stationary-energy/scope";
import { cases } from "./helpers/cases";

describe("stationaryEnergyScopeIdentity", () => {
  it("returns the scope identity or null", () =>
    cases({
      "returns null when the scope input is missing": async () => {
        expect(stationaryEnergyScopeIdentity(null)).toBeNull();
      },
      "returns named scope fields for real inputs": async () => {
        expect(
          stationaryEnergyScopeIdentity({
            sector_reference_number: "I",
            subsector_reference_number: "I.1",
            subcategory_reference_number: "I.1.1",
            scope_id: "scope-1",
          }),
        ).toEqual({
          sector: "I",
          subsector: "I.1",
          subcategory: "I.1.1",
          scopeId: "scope-1",
        });
      },
    }));
});

describe("stationaryEnergyScopeMatchesTarget", () => {
  it("matches source scope against the target scope", () =>
    cases({
      "matches when the source satisfies the target scope": async () => {
        expect(
          stationaryEnergyScopeMatchesTarget(
            {
              sector_reference_number: "I",
              subsector_reference_number: "I.1",
            },
            {
              sector_reference_number: "I",
              subsector_reference_number: "I.1",
              subcategory_reference_number: "I.1.1",
            },
          ),
        ).toBe(true);
      },
      "rejects a target with no scope identity": async () => {
        expect(
          stationaryEnergyScopeMatchesTarget(
            {},
            { sector_reference_number: "I" },
          ),
        ).toBe(false);
      },
      "rejects mismatched scoped values": async () => {
        expect(
          stationaryEnergyScopeMatchesTarget(
            { subsector_reference_number: "I.1" },
            { subsector_reference_number: "I.2" },
          ),
        ).toBe(false);
      },
    }));
});
