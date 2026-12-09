import Module from "node:module";

type ResolveFilename = (
  request: string,
  parent: unknown,
  isMain?: boolean,
  options?: unknown,
) => string;

type ModuleInternals = { _resolveFilename?: ResolveFilename };

const INSTALLED = Symbol.for("citycatalyst.moduleResolutionCache");

/**
 * Remembers what absolute module paths resolve to.
 *
 * `next start` calls `require()` on its manifest files and on the compiled
 * proxy several hundred times per request. Node answers a repeated `require`
 * from a cache without resolving anything, but the Highlight SDK's
 * OpenTelemetry hook (require-in-the-middle) replaces `Module.prototype.require`
 * with a wrapper that resolves the path first on every call. Each resolution
 * walks up the directory tree with `stat` calls looking for a package.json.
 * On the 1-CPU pod that was about half of the CPU time of every request.
 *
 * Only absolute paths are remembered: what they resolve to does not depend on
 * the requiring module, and a production build's files do not change while
 * the server runs. Relative and bare requests go through untouched.
 *
 * Returns false when it did not install: already installed, or Node no longer
 * exposes `Module._resolveFilename`, the internal hook that require-in-the-middle
 * and Next's own require hook rely on as well.
 */
export function installModuleResolutionCache(
  target: ModuleInternals = Module as unknown as ModuleInternals,
): boolean {
  const original = target._resolveFilename;
  if (typeof original !== "function") return false;
  if ((original as unknown as Record<symbol, boolean>)[INSTALLED]) return false;

  const resolved = new Map<string, string>();
  const cached: ResolveFilename = function (
    this: unknown,
    request,
    parent,
    isMain,
    options,
  ) {
    // `options` carries custom search paths or conditions, which change the answer.
    if (
      options !== undefined ||
      typeof request !== "string" ||
      request.charCodeAt(0) !== 47 /* "/" */
    ) {
      return original.call(this, request, parent, isMain, options);
    }
    const known = resolved.get(request);
    if (known !== undefined) return known;
    // A request that fails to resolve throws and is not remembered.
    const filename = original.call(this, request, parent, isMain, options);
    resolved.set(request, filename);
    return filename;
  };
  (cached as unknown as Record<symbol, boolean>)[INSTALLED] = true;
  target._resolveFilename = cached;
  return true;
}
