/**
 * Adds the trailing slash that `trailingSlash: true` in next.config.mjs makes
 * canonical. Without it Next.js answers every request with a 308 redirect to
 * the slashed path first, which costs one extra round trip per API call.
 *
 * Absolute URLs and paths that end in a file extension are returned unchanged;
 * Next.js does not redirect the latter.
 */
export function withTrailingSlash(url: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith("//")) {
    return url;
  }

  const suffixStart = url.search(/[?#]/);
  const path = suffixStart === -1 ? url : url.slice(0, suffixStart);
  const suffix = suffixStart === -1 ? "" : url.slice(suffixStart);

  if (path === "" || path.endsWith("/")) {
    return url;
  }

  const lastSegment = path.slice(path.lastIndexOf("/") + 1);
  if (lastSegment.includes(".")) {
    return url;
  }

  return `${path}/${suffix}`;
}
