/**
 * Runs once when the Next.js server starts, before it handles requests.
 */
export async function register() {
  // Not in the Edge runtime (no node:module), and not in `next dev`, where
  // files are rebuilt while the server runs.
  if (
    process.env.NEXT_RUNTIME === "nodejs" &&
    process.env.NODE_ENV === "production"
  ) {
    const { installModuleResolutionCache } =
      await import("@/lib/server/module-resolution-cache");
    installModuleResolutionCache();
  }
}
