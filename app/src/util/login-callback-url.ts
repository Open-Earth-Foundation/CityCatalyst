/**
 * Works out where the login page sends the user after signing in.
 *
 * Only same-site paths are kept. A callbackUrl that can't be decoded, such as
 * `%`, is ignored like any other invalid value, so a malformed link falls back
 * to the default destination instead of crashing the login page.
 */
export function getLoginCallbackUrl(
  queryParams: Record<string, string>,
): string {
  let callbackUrl = "";
  try {
    callbackUrl = decodeURIComponent(queryParams.callbackUrl || "");
  } catch {
    callbackUrl = "";
  }
  if (callbackUrl && !callbackUrl.startsWith("/")) {
    callbackUrl = "";
  }
  if (!callbackUrl && !("token" in queryParams)) {
    callbackUrl = "/";
  }
  return callbackUrl;
}
