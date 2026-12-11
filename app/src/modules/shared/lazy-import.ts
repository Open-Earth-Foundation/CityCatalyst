/**
 * Memoises a dynamic import, so a heavy server-only module loads on first use
 * instead of when the route that imports its caller starts, and later calls
 * reuse the same promise. A failed load is not kept, so the next call retries.
 */
export function lazyImport<T>(load: () => Promise<T>): () => Promise<T> {
  let pending: Promise<T> | undefined;
  return () => {
    pending ??= load().catch((error: unknown) => {
      pending = undefined;
      throw error;
    });
    return pending;
  };
}
