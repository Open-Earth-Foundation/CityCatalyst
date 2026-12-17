import { describe, expect, it } from "@jest/globals";
import { createRequire } from "node:module";

const { rollbackOrder } = createRequire(import.meta.url)(
  "../../scripts/check-migration-rollbacks.cjs",
) as { rollbackOrder: (added: string[], existing: string[]) => string[] };

describe("Agent migration rollback selection", () => {
  it("rejects a migration interleaved with already released history", () => {
    expect(() =>
      rollbackOrder(
        ["20261101120000-pr-change.cjs"],
        ["20261201120000-existing.cjs", "20261001120000-existing.cjs"],
      ),
    ).toThrow(
      "Rename these migrations with a later timestamp: 20261101120000-pr-change.cjs",
    );
  });

  it("rolls back only the added migrations, latest first", () => {
    expect(
      rollbackOrder(
        ["20261210120000-first.cjs", "20261211120000-second.cjs"],
        ["20261201120000-existing.cjs"],
      ),
    ).toEqual(["20261211120000-second.cjs", "20261210120000-first.cjs"]);
  });

  it("leaves existing migrations alone when the PR adds none", () => {
    expect(rollbackOrder([], ["20261201120000-existing.cjs"])).toEqual([]);
  });
});
