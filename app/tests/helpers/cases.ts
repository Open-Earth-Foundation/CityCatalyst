import { afterEach, expect, jest } from "@jest/globals";
import { types } from "node:util";

// A timeout does not cancel the test's promises. Invalidate their continuations
// during teardown, even when the next test has the same name.
let testGeneration = 0;
afterEach(() => {
  testGeneration++;
});

type CaseBody = () => void | Promise<void>;

type CaseEntries = ReadonlyArray<readonly [label: string, body: CaseBody]>;

export type CaseList = Record<string, CaseBody> | CaseEntries;

export interface CasesOptions {
  /**
   * Runs before every case except the first. Put the file's `afterEach` work
   * here, then its `beforeEach` work, so each case starts from the same state
   * a separate test would.
   */
  reset?: CaseBody;
}

// Errors from Node built-ins (fs, child_process, fetch) come from outside
// Jest's vm context, so `instanceof Error` misses them.
function isError(error: unknown): error is Error {
  return error instanceof Error || types.isNativeError(error);
}

function describeFailure(label: string, error: unknown): string {
  if (isError(error)) {
    return `Case "${label}": ${error.stack ?? error.message}`;
  }
  return `Case "${label}": ${String(error)}`;
}

// Keep Jest's matcher details and original stack without changing an error
// that a mock or another test may reuse. Getter-only errors work here too.
function labelFailure(label: string, error: unknown): Error {
  const description = describeFailure(label, error);
  const labelled = new Error(
    isError(error) ? `Case "${label}": ${error.message}` : description,
    { cause: error },
  );
  labelled.stack = description;
  if (isError(error) && "matcherResult" in error) {
    Object.defineProperty(labelled, "matcherResult", {
      value: error.matcherResult,
      enumerable: true,
    });
  }
  return labelled;
}

/**
 * Runs several labelled cases inside one Jest test.
 *
 * Use it where several checks cover the same unit and differ only in input.
 * Cases continue after assertion failures and the error names each failing
 * case. Jest reports timing and name filters for the enclosing test only.
 *
 * Mock calls are cleared before each later case, which is what `clearMocks`
 * in jest.config.ts does between tests. Anything else a `beforeEach` or
 * `afterEach` would do belongs in `options.reset`.
 *
 * Cases share the enclosing test's timeout. Jest cannot cancel an in-flight
 * body or reset. After teardown, or once Jest starts the next test, a resumed
 * group stops before clearing mocks or starting another reset/body. In-flight
 * work still needs its own cleanup; Jest's timeout message names no case.
 */
export function cases(list: CaseEntries, options?: CasesOptions): Promise<void>;
export function cases(
  list: Record<string, CaseBody>,
  options?: CasesOptions,
): Promise<void>;
export async function cases(
  list: CaseList,
  options: CasesOptions = {},
): Promise<void> {
  const entries: CaseEntries = Array.isArray(list)
    ? list
    : Object.entries(list);
  const failures: Array<{ label: string; error: unknown }> = [];

  const generation = testGeneration;
  const testName = expect.getState().currentTestName;
  const isActive = () =>
    generation === testGeneration &&
    testName === expect.getState().currentTestName;

  for (const [index, [label, body]] of entries.entries()) {
    if (!isActive()) return;
    try {
      if (index > 0) {
        jest.clearAllMocks();
        await options.reset?.();
      }
      if (!isActive()) return;
      await body();
    } catch (error) {
      failures.push({ label, error });
    }
  }

  if (!isActive() || failures.length === 0) {
    return;
  }

  if (failures.length === 1) {
    const [{ label, error }] = failures;
    throw labelFailure(label, error);
  }

  throw new Error(
    `${failures.length} of ${entries.length} cases failed:\n\n` +
      failures
        .map(({ label, error }) => describeFailure(label, error))
        .join("\n\n"),
  );
}
