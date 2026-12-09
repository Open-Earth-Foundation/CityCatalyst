import { describe, expect, it, jest } from "@jest/globals";
import { installModuleResolutionCache } from "@/lib/server/module-resolution-cache";

type Resolver = (
  request: string,
  parent?: unknown,
  isMain?: boolean,
  options?: unknown,
) => string;

function fakeModule() {
  const original = jest.fn((request: string) => {
    if (request.endsWith("missing.js")) {
      throw Object.assign(new Error(`Cannot find module '${request}'`), {
        code: "MODULE_NOT_FOUND",
      });
    }
    return request.endsWith(".js") ? request : `${request}.js`;
  });
  const target: { _resolveFilename: Resolver } = {
    _resolveFilename: original as unknown as Resolver,
  };
  return { original, target };
}

describe("installModuleResolutionCache", () => {
  it("resolves an absolute path once and answers repeats from memory", () => {
    const { original, target } = fakeModule();
    expect(installModuleResolutionCache(target)).toBe(true);

    const parentA = { id: "a" };
    const parentB = { id: "b" };
    expect(target._resolveFilename("/app/.next/server/manifest", parentA)).toBe(
      "/app/.next/server/manifest.js",
    );
    expect(target._resolveFilename("/app/.next/server/manifest", parentB)).toBe(
      "/app/.next/server/manifest.js",
    );
    expect(original).toHaveBeenCalledTimes(1);
  });

  it("passes relative and bare requests through every time", () => {
    const { original, target } = fakeModule();
    installModuleResolutionCache(target);

    target._resolveFilename("./sibling", {});
    target._resolveFilename("./sibling", {});
    target._resolveFilename("sequelize", {});
    target._resolveFilename("sequelize", {});
    expect(original).toHaveBeenCalledTimes(4);
  });

  it("does not remember a resolution made with custom options", () => {
    const { original, target } = fakeModule();
    installModuleResolutionCache(target);

    const options = { paths: ["/elsewhere"] };
    target._resolveFilename("/app/a.js", {}, false, options);
    target._resolveFilename("/app/a.js", {}, false, options);
    expect(original).toHaveBeenCalledTimes(2);
    expect(original).toHaveBeenLastCalledWith("/app/a.js", {}, false, options);
  });

  it("does not remember a failed resolution", () => {
    const { original, target } = fakeModule();
    installModuleResolutionCache(target);

    expect(() => target._resolveFilename("/app/missing.js", {})).toThrow(
      "Cannot find module",
    );
    expect(() => target._resolveFilename("/app/missing.js", {})).toThrow(
      "Cannot find module",
    );
    expect(original).toHaveBeenCalledTimes(2);
  });

  it("installs once and leaves a module without the hook alone", () => {
    const { target } = fakeModule();
    expect(installModuleResolutionCache(target)).toBe(true);
    const installed = target._resolveFilename;
    expect(installModuleResolutionCache(target)).toBe(false);
    expect(target._resolveFilename).toBe(installed);

    expect(installModuleResolutionCache({})).toBe(false);
  });

  it("keeps the caller's this for the underlying resolver", () => {
    const seen: unknown[] = [];
    const target = {
      _resolveFilename(this: unknown, request: string) {
        seen.push(this);
        return request;
      },
    };
    installModuleResolutionCache(target);
    target._resolveFilename("/app/b.js");
    expect(seen).toEqual([target]);
  });
});
