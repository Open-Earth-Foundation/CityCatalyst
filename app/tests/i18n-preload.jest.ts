import { describe, expect, it } from "@jest/globals";
import fs from "node:fs";
import path from "node:path";
import { namespacesForPath } from "@/modules/shared";

const city = "5eed0000-0000-4000-8000-000000000004";
const inventory = "5eed0000-0000-4000-8000-000000202400";
const shell = ["cookie-consent", "navigation", "chat"];

describe("namespacesForPath", () => {
  it.each([
    ["/en/auth/login/", [...shell, "auth"]],
    ["/en/public/cities/x/dashboard/", shell],
    ["/", shell],
    ["/en/settings/", [...shell, "dashboard", "settings"]],
    ["/pt/cities/", [...shell, "dashboard"]],
    [`/en/cities/${city}/`, [...shell, "dashboard", "error"]],
    [`/en/cities/${city}/GHGI/${inventory}/`, [...shell, "dashboard", "data"]],
    [
      `/en/cities/${city}/GHGI/${inventory}/data/1/`,
      [...shell, "dashboard", "data"],
    ],
    [
      `/en/cities/${city}/HIAP/${inventory}/`,
      [...shell, "dashboard", "hiap", "data"],
    ],
    [
      `/en/cities/${city}/dashboard/`,
      [...shell, "dashboard", "data", "hiap", "ccra"],
    ],
    ["/en/cities/onboarding/setup/", [...shell, "dashboard", "onboarding"]],
    [
      `/en/cities/${city}/GHGI/onboarding/`,
      [...shell, "dashboard", "onboarding"],
    ],
  ])("%s", (pathname, expected) => {
    expect(namespacesForPath(pathname)).toEqual(expected);
  });

  it("only names namespaces that exist", () => {
    const existing = fs
      .readdirSync(path.join(process.cwd(), "src/i18n/locales/en"))
      .map((file) => file.replace(/\.json$/, ""));
    const paths = [
      "/en/auth/login/",
      "/en/settings/",
      "/en/admin/",
      "/en/organization/x/project/",
      "/en/cities/onboarding/",
      `/en/cities/${city}/`,
      `/en/cities/${city}/GHGI/${inventory}/`,
      `/en/cities/${city}/HIAP/${inventory}/`,
      `/en/cities/${city}/dashboard/`,
      `/en/cities/${city}/MEED/${inventory}/`,
      `/en/cities/${city}/concept-notes/`,
    ];
    for (const pathname of paths) {
      for (const namespace of namespacesForPath(pathname)) {
        expect(existing).toContain(namespace);
      }
    }
  });
});
