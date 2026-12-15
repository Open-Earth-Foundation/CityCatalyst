import { describe, expect, it, jest } from "@jest/globals";
import { lazyImport } from "@/util/lazy-import";

describe("lazyImport", () => {
  it("does not load until first use and reuses the loaded module", async () => {
    const load = jest.fn(async () => ({ value: 42 }));
    const getModule = lazyImport(load);

    expect(load).not.toHaveBeenCalled();
    const [first, second] = await Promise.all([getModule(), getModule()]);
    const third = await getModule();

    expect(load).toHaveBeenCalledTimes(1);
    expect(first).toBe(second);
    expect(third).toBe(first);
  });

  it("retries after a failed load instead of caching the failure", async () => {
    const load = jest
      .fn<() => Promise<{ value: number }>>()
      .mockRejectedValueOnce(new Error("chunk failed"))
      .mockResolvedValueOnce({ value: 1 });
    const getModule = lazyImport(load);

    await expect(getModule()).rejects.toThrow("chunk failed");
    await expect(getModule()).resolves.toEqual({ value: 1 });
    expect(load).toHaveBeenCalledTimes(2);
  });
});
