import { describe, expect, it, jest } from "@jest/globals";
import { cases } from "./helpers/cases";

describe("cases helper", () => {
  it("runs every case, resets between them and names each failing case", async () => {
    const mock = jest.fn();
    const reset = jest.fn();
    const order: string[] = [];
    const callsSeenAtStart: number[] = [];
    const body =
      (label: string, fail = false) =>
      () => {
        callsSeenAtStart.push(mock.mock.calls.length);
        order.push(label);
        mock();
        if (fail) {
          expect(label).toBe("never");
        }
      };

    // All pass: resolves, with mock calls cleared before each later case.
    await cases({ a: body("a"), b: body("b") });
    expect(order).toEqual(["a", "b"]);
    expect(callsSeenAtStart).toEqual([0, 0]);

    // The reset option runs before each case but the first. The list form
    // works like the object form.
    await cases(
      [
        ["c", body("c")],
        ["d", body("d")],
        ["e", body("e")],
      ],
      {
        reset: () => {
          reset(order.length);
        },
      },
    );
    // clearAllMocks ran before case "e", so only the last reset call remains.
    expect(reset.mock.calls).toEqual([[4]]);

    // One failure: the original assertion error, with the case named.
    order.length = 0;
    await expect(
      cases({ f: body("f"), g: body("g", true), h: body("h") }),
    ).rejects.toThrow(/^Case "g": [^]*toBe/);
    expect(order).toEqual(["f", "g", "h"]);

    // Several failures: one error that names each failing case.
    const failure = await cases({
      i: body("i", true),
      j: body("j"),
      k: async () => {
        throw "plain value";
      },
    }).catch((error: Error) => error);
    expect((failure as Error).message).toMatch(/^2 of 3 cases failed:/);
    expect((failure as Error).message).toContain('Case "i": ');
    expect((failure as Error).message).toContain('Case "k": plain value');
    expect((failure as Error).message).not.toContain('Case "j"');

    // A failing reset is reported against the case it was preparing.
    await expect(
      cases(
        { l: body("l"), m: body("m") },
        {
          reset: () => {
            throw new Error("reset broke");
          },
        },
      ),
    ).rejects.toThrow('Case "m": reset broke');
  });
});
