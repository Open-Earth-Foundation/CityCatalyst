import Module from "node:module";

type ResolveFilename = (
  request: string,
  parent: unknown,
  isMain?: boolean,
  options?: unknown,
) => string;

type ModuleInternals = { _resolveFilename?: ResolveFilename };

const INSTALLED = Symbol.for("citycatalyst.moduleResolutionCache");

// Highlight's require hook resolves even cached modules on every request.
// Only absolute paths in immutable production builds are independent of
// the parent module. Skip installation if Node drops this internal hook.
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
