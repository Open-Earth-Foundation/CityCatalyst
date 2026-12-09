/**
 * The translation namespaces a page is known to use, by its path.
 *
 * The client loads each namespace as its own file when the first component that
 * needs it renders, and that component suspends until the file arrives. A page
 * whose nested components use different namespaces therefore loads them one
 * after another, with a render in between each. Asking for the known ones
 * together when the page starts removes those steps.
 *
 * A namespace missing here still loads on first use, as before. One listed
 * here that a page does not use costs one small request.
 */
export function namespacesForPath(pathname: string): string[] {
  const segments = pathname.split("/").filter(Boolean);
  const section = segments[1];
  // Used by the cookie banner, the navigation bar and the chat button.
  const namespaces = ["cookie-consent", "navigation", "chat"];

  if (section === "auth") return [...namespaces, "auth"];
  if (section === "public" || !section) return namespaces;

  // The navigation drawer.
  namespaces.push("dashboard");
  if (section === "settings") namespaces.push("settings");
  if (section === "admin") namespaces.push("admin");
  if (section === "organization") namespaces.push("organization");
  if (section === "cities") {
    const module_ = segments[3];
    if (segments.includes("onboarding")) {
      namespaces.push("onboarding");
    } else if (segments.length === 3) {
      // The city home.
      namespaces.push("error");
    } else if (module_ === "GHGI") {
      namespaces.push("data");
    } else if (module_ === "HIAP") {
      namespaces.push("hiap", "data");
    } else if (module_ === "dashboard") {
      namespaces.push("data", "hiap", "ccra");
    } else if (module_ === "MEED") {
      namespaces.push("meed");
    } else if (module_ === "concept-notes") {
      namespaces.push("concept-notes");
    }
  }
  return namespaces;
}
