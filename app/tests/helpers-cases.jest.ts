import { describe, expect, it, jest } from "@jest/globals";
import { runInNewContext } from "node:vm";
import { cases } from "./helpers/cases";

describe("cases helper", () => {
  it("runs every case, resets between them and names each failing case", async () => {
    const mock = jest.fn();
    const resets: number[] = [];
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
    order.length = 0;
    await cases(
      [
        ["c", body("c")],
        ["d", body("d")],
        ["e", body("e")],
      ],
      {
        reset: () => {
          resets.push(order.length);
        },
      },
    );
    expect(order).toEqual(["c", "d", "e"]);
    expect(resets).toEqual([1, 2]);

    // One failure: the original assertion error is rethrown with the case
    // named, so Jest still shows its matcher diff and code frame.
    order.length = 0;
    let original: unknown;
    const single = await cases({
      f: body("f"),
      g: () => {
        try {
          body("g", true)();
        } catch (error) {
          original = error;
          throw error;
        }
      },
      h: body("h"),
    }).catch((error: unknown) => error);
    expect(order).toEqual(["f", "g", "h"]);
    expect(single).toBe(original);
    expect((single as Error).message).toMatch(/^Case "g": [^]*toBe/);
    expect((single as Error).stack).toMatch(/^Case "g": /);
    expect(single).toHaveProperty("matcherResult");

    // An error whose message cannot be reassigned (ZodError, DOMException) is
    // wrapped, with the case named and the original kept as the cause.
    class GetterOnlyError extends Error {
      get message() {
        return "getter-only";
      }
    }
    const frozen = new GetterOnlyError();
    const wrapped = await cases({ n: () => Promise.reject(frozen) }).catch(
      (error: unknown) => error,
    );
    expect((wrapped as Error).message).toMatch(/^Case "n": [^]*getter-only/);
    expect((wrapped as Error).cause).toBe(frozen);

    // An error from another realm (Node built-ins) keeps its own stack.
    const foreign = runInNewContext('new Error("from another realm")');
    expect(foreign instanceof Error).toBe(false);
    const named = await cases({ o: () => Promise.reject(foreign) }).catch(
      (error: unknown) => error,
    );
    expect(named).toBe(foreign);
    expect((named as Error).message).toBe('Case "o": from another realm');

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
