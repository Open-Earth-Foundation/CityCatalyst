/** @jest-environment jsdom */

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";

type AccessStatus = {
  isProjectAdmin: boolean;
  isOrgOwner: boolean;
  isCollaborator: boolean;
};
const noAccess: AccessStatus = {
  isProjectAdmin: false,
  isOrgOwner: false,
  isCollaborator: false,
};

// What the two gate queries report, set by each test.
const queries = {
  user: {
    data: undefined as { role?: string; email?: string } | undefined,
    isLoading: true,
  },
  access: { data: undefined as AccessStatus | undefined, isLoading: true },
};
let pathname = "/en/cities/";

jest.unstable_mockModule("@/services/api", () => ({
  api: {
    useGetUserInfoQuery: (_: unknown, options?: { skip?: boolean }) =>
      options?.skip ? { data: undefined, isLoading: false } : queries.user,
  },
  useGetUserAccessStatusQuery: (_: unknown, options?: { skip?: boolean }) =>
    options?.skip ? { data: undefined, isLoading: false } : queries.access,
}));
jest.unstable_mockModule("next/navigation", () => ({
  usePathname: () => pathname,
}));
jest.unstable_mockModule("@/util/feature-flags", () => ({
  FeatureFlags: { ENTERPRISE_MODE: "ENTERPRISE_MODE" },
  hasFeatureFlag: () => true,
}));
jest.unstable_mockModule("@/components/ProgressLoader", () => ({
  default: () => <div data-testid="spinner" />,
}));
jest.unstable_mockModule("@/components/NoAccess", () => ({
  default: () => <div data-testid="no-access" />,
}));

const { ClientRootLayout } = await import("@/components/ClientRootLayout");

let root: Root;
let container: HTMLDivElement;
let pageMounts = 0;

function Page() {
  useEffect(() => {
    pageMounts++;
  }, []);
  return <div data-testid="page" />;
}

async function render(mountChildrenEarly: boolean) {
  await act(async () =>
    root.render(
      <ClientRootLayout lng="en" mountChildrenEarly={mountChildrenEarly}>
        <Page />
      </ClientRootLayout>,
    ),
  );
}

const find = (id: string) =>
  container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const pageDisplay = () => find("page")?.parentElement?.style.display;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  queries.user = { data: undefined, isLoading: true };
  queries.access = { data: undefined, isLoading: true };
  pathname = "/en/cities/";
  pageMounts = 0;
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  globalThis.IS_REACT_ACT_ENVIRONMENT = false;
});

describe("ClientRootLayout", () => {
  it("shows only the spinner while the access check runs", async () => {
    await render(false);
    expect(find("spinner")).not.toBeNull();
    expect(find("page")).toBeNull();
    expect(pageMounts).toBe(0);
  });

  it("mounts the page hidden during the check when told to", async () => {
    await render(true);
    expect(find("spinner")).not.toBeNull();
    expect(pageMounts).toBe(1);
    expect(pageDisplay()).toBe("none");
  });

  it("reveals an early page in place, without mounting it again", async () => {
    await render(true);
    queries.user = { data: { role: "user" }, isLoading: false };
    queries.access = { data: noAccess, isLoading: false };
    await render(true);
    expect(find("spinner")).toBeNull();
    expect(pageDisplay()).toBe("contents");
    expect(pageMounts).toBe(1);
  });

  it("shows NoAccess and no page when access is denied", async () => {
    queries.user = {
      data: { role: undefined, email: "a@b.c" },
      isLoading: false,
    };
    queries.access = { data: noAccess, isLoading: false };
    await render(false);
    expect(find("no-access")).not.toBeNull();
    expect(find("page")).toBeNull();
    expect(pageMounts).toBe(0);
  });

  it("removes an early page when the check ends in a denial", async () => {
    await render(true);
    expect(pageMounts).toBe(1);
    queries.user = { data: { role: undefined }, isLoading: false };
    queries.access = { data: noAccess, isLoading: false };
    await render(true);
    expect(find("no-access")).not.toBeNull();
    expect(find("page")).toBeNull();
  });

  it("does not mount early on a page reached by client navigation", async () => {
    queries.user = { data: { role: "user" }, isLoading: false };
    queries.access = { data: noAccess, isLoading: false };
    await render(true);
    expect(pageDisplay()).toBe("contents");

    // A later page whose check is still pending waits for it, visible spinner only.
    pathname = "/en/settings/";
    queries.user = { data: undefined, isLoading: true };
    queries.access = { data: undefined, isLoading: true };
    await render(true);
    expect(find("spinner")).not.toBeNull();
    expect(find("page")).toBeNull();
  });

  it("skips the check on public pages and shows them at once", async () => {
    pathname = "/en/public/cities/x/dashboard/";
    await render(false);
    expect(find("spinner")).toBeNull();
    expect(pageDisplay()).toBe("contents");
  });
});
