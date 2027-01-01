import { afterEach, describe, expect, it, jest } from "@jest/globals";

const originalFlags = process.env.NEXT_PUBLIC_FEATURE_FLAGS;

/**
 * The server flags are read from NEXT_PUBLIC_FEATURE_FLAGS once per module
 * instance, so each case sets the variable and loads a fresh copy.
 */
async function loadFlagWith(flags: string | undefined) {
  if (flags === undefined) delete process.env.NEXT_PUBLIC_FEATURE_FLAGS;
  else process.env.NEXT_PUBLIC_FEATURE_FLAGS = flags;
  jest.resetModules();
  return import("@/backend/pdf-extraction/host/flag");
}

function thrownBy(run: () => void): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  return undefined;
}

afterEach(() => {
  if (originalFlags === undefined) delete process.env.NEXT_PUBLIC_FEATURE_FLAGS;
  else process.env.NEXT_PUBLIC_FEATURE_FLAGS = originalFlags;
});

describe("the PDF extractor flag", () => {
  it("is on when NEXT_PUBLIC_FEATURE_FLAGS lists PDF_EXTRACTOR_SERVICE", async () => {
    const flag = await loadFlagWith("CCRA_MODULE, PDF_EXTRACTOR_SERVICE");
    expect(flag.isPdfExtractorEnabled()).toBe(true);
    expect(thrownBy(flag.assertPdfExtractorEnabled)).toBeUndefined();
  });

  it.each([
    ["lists other flags only", "CCRA_MODULE,CA_SERVICE_INTEGRATION"],
    ["is empty", ""],
    ["is not set", undefined],
  ])("is off when NEXT_PUBLIC_FEATURE_FLAGS %s", async (_case, flags) => {
    const flag = await loadFlagWith(flags);
    expect(flag.isPdfExtractorEnabled()).toBe(false);
  });

  it("answers 404 Not found when off, as if the extractor did not exist", async () => {
    const flag = await loadFlagWith("CCRA_MODULE");
    expect(thrownBy(flag.assertPdfExtractorEnabled)).toMatchObject({
      status: 404,
      message: "Not found",
    });
  });
});
