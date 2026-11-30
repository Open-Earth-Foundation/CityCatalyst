import { expect as baseExpect, test, type Page } from "@playwright/test";
import { skipCookieConsent } from "./helpers";

// Cold Next.js routes can take several seconds to compile on a dev server.
const expect = baseExpect.configure({ timeout: 15000 });
test.describe.configure({ timeout: 60000 });

const firstOrganization = "d541f44c-6b4a-468f-9647-e62d92865894";
const activeOrganization = "fabde3bb-5829-43dc-9569-f0d892bc5968";
const cityId = "24ae3cdc-4e21-471a-bd01-bb78ece6ec29";
const latest = "661d34fc-c5d6-4729-8b45-ba5b517e22e9";
const ghgi = `/en/cities/${cityId}/GHGI/`;
const projects = [
  { projectId: "first", organizationId: firstOrganization },
  { projectId: "second", organizationId: activeOrganization },
];

// Restore the intercepted endpoint at the click, including when RTK Query
// resubscribes while the error screen is mounted.
async function retryRequest(page: Page) {
  await page.getByRole("button", { name: "Try again" }).evaluate((button) => {
    document.documentElement.dataset.retryRequested = "true";
    button.click();
  });
}
const retryRequested = (page: Page) =>
  page.evaluate(() => !!document.documentElement.dataset.retryRequested);

test.beforeEach(async ({ page, context }) => {
  await skipCookieConsent(context);
  await page.route(/\/api\/v1\/user\/?$/, async (route) =>
    route.fulfill({ json: { data: { role: "user", name: "Journey tester" } } }),
  );
  await page.route(/\/user\/access-status\/?$/, (route) =>
    route.fulfill({ json: { data: { isProjectAdmin: true } } }),
  );
});

test("home retries projects in place and opens the active organization", async ({
  page,
}) => {
  // Persist the switcher's choice as on a previous signed-in visit.
  await page.goto("/assets/icon.svg");
  await page.evaluate((organizationId) => {
    localStorage.setItem(
      "organization",
      JSON.stringify({ organizationId, active: true }),
    );
  }, activeOrganization);
  const organizations = [firstOrganization, activeOrganization].map(
    (organizationId) => ({
      organizationId,
      name: organizationId,
      active: true,
    }),
  );
  await page.route(/\/user\/organizations\/?$/, (route) =>
    route.fulfill({ json: { data: organizations } }),
  );
  await page.route(
    new RegExp(`/organizations/${activeOrganization}/?$`),
    (route) => route.fulfill({ json: organizations[1] }),
  );
  await page.route(
    new RegExp(`/organizations/${activeOrganization}/projects/?$`),
    (route) => route.fulfill({ json: [] }),
  );
  let successfulRequests = 0;
  await page.route(/\/user\/projects\/?\?view=routing$/, async (route) => {
    if (!(await retryRequested(page)))
      return route.fulfill({ status: 503, json: {} });
    successfulRequests++;
    return route.fulfill({ json: projects });
  });
  await page.goto("/en/");
  await expect(
    page.getByRole("alert").filter({ hasText: "load your projects" }),
  ).toBeVisible();
  await page.evaluate(
    () => (document.documentElement.dataset.journey = "same visit"),
  );
  await retryRequest(page);
  await expect(page).toHaveURL(
    new RegExp(`/organization/${activeOrganization}/project/?$`),
  );
  expect(successfulRequests).toBe(1);
  await expect(page.locator("html")).toHaveAttribute(
    "data-journey",
    "same visit",
  );
});

test("home can retry a failed profile lookup", async ({ page }) => {
  await page.route(/\/api\/v1\/user\/?$/, async (route) =>
    (await retryRequested(page))
      ? route.fulfill({ json: { data: { role: "user" } } })
      : route.fulfill({ status: 503, json: {} }),
  );
  await page.route(/\/user\/projects\/?\?view=routing$/, (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto("/en/");
  await expect(page.getByText("We couldn't load your profile.")).toBeVisible();
  await retryRequest(page);
  await expect(page).toHaveURL(/\/en\/cities\/$/);
});

for (const count of [0, 1]) {
  test(`home opens cities with ${count} projects`, async ({ page }) => {
    await page.route(/\/user\/projects\/?\?view=routing$/, (route) =>
      route.fulfill({ json: projects.slice(0, count) }),
    );
    await page.goto("/en/");
    await expect(page).toHaveURL(/\/en\/cities\/$/);
  });
}

test.beforeEach(async ({ page }) => {
  await page.route(/\/modules\/[^/]+\/access\/?$/, (route) =>
    route.fulfill({ json: { data: { hasAccess: true } } }),
  );
});

test("inventory years can retry while the profile is pending", async ({
  page,
}) => {
  let releaseProfile!: () => void;
  const pending = new Promise<void>((resolve) => {
    releaseProfile = resolve;
  });
  await page.route(/\/api\/v1\/user\/?$/, async (route) => {
    await pending;
    await route.fulfill({ json: { data: { role: "user" } } });
  });
  await page.route(/\/years\/?$/, async (route) =>
    !(await retryRequested(page))
      ? route.fulfill({ status: 503, json: {} })
      : route.fulfill({
          json: {
            data: {
              years: [
                { year: 2022, inventoryId: cityId },
                { year: 2024, inventoryId: latest },
                { year: 2020, inventoryId: cityId },
              ],
            },
          },
        }),
  );
  try {
    await page.goto(ghgi);
    await expect(
      page.getByRole("alert").filter({ hasText: "inventory years" }),
    ).toBeVisible();
    expect(new URL(page.url()).pathname).toBe(ghgi);
    await retryRequest(page);
    await expect(page).toHaveURL(new RegExp(`/GHGI/${latest}/?$`));
  } finally {
    releaseProfile();
  }
});

test("an empty years response opens onboarding for the requested city", async ({
  page,
}) => {
  await page.route(/\/years\/?$/, async (route) =>
    route.fulfill({ json: { data: { years: [] } } }),
  );
  await page.goto(ghgi);
  await expect(page).toHaveURL(new RegExp(ghgi + "onboarding/?$"));
});

test("a forbidden years request displays the city access notice", async ({
  page,
}) => {
  await page.route(/\/years\/?$/, async (route) =>
    route.fulfill({ status: 403, json: {} }),
  );
  await page.goto(ghgi);
  await expect(page.getByText("Access Denied", { exact: true })).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(ghgi);
});

test("denied module access returns home even if an inventory exists", async ({
  page,
}) => {
  await page.route(/\/modules\/[^/]+\/access\/?$/, (route) =>
    route.fulfill({ json: { data: { hasAccess: false } } }),
  );
  await page.route(/\/years\/?$/, (route) =>
    route.fulfill({
      json: { data: { years: [{ year: 2024, inventoryId: latest }] } },
    }),
  );
  await page.route(/\/user\/projects\/?\?view=routing$/, (route) =>
    route.fulfill({ json: [] }),
  );
  await page.goto(ghgi);
  await expect(page).toHaveURL(/\/en\/cities\/$/);
});
