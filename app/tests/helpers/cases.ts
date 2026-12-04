import { jest } from "@jest/globals";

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

function describeFailure(label: string, error: unknown): string {
  if (error instanceof Error) {
    return `Case "${label}": ${error.stack ?? error.message}`;
  }
  return `Case "${label}": ${String(error)}`;
}

/**
 * Runs several labelled cases inside one Jest test.
 *
 * Use it where several checks cover the same unit and differ only in input.
 * Every case runs even when an earlier one fails, and the error names each
 * failing case, so a failure is reported as precisely as with separate tests.
 *
 * Mock calls are cleared before each later case, which is what `clearMocks`
 * in jest.config.ts does between tests. Anything else a `beforeEach` or
 * `afterEach` would do belongs in `options.reset`.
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

  for (const [index, [label, body]] of entries.entries()) {
    try {
      if (index > 0) {
        jest.clearAllMocks();
        await options.reset?.();
      }
      await body();
    } catch (error) {
      failures.push({ label, error });
    }
  }

  if (failures.length === 0) {
    return;
  }

  if (failures.length === 1) {
    const [{ label, error }] = failures;
    if (error instanceof Error) {
      // Keep the original error so Jest still shows its diff and code frame.
      error.stack = describeFailure(label, error);
      error.message = `Case "${label}": ${error.message}`;
      throw error;
    }
    throw new Error(describeFailure(label, error));
  }

  throw new Error(
    `${failures.length} of ${entries.length} cases failed:\n\n` +
      failures
        .map(({ label, error }) => describeFailure(label, error))
        .join("\n\n"),
  );
}
