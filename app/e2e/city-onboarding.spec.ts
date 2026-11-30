import { test as base, expect } from "@playwright/test";
import { DEFAULT_ORGANIZATION_ID } from "@/util/constants";
import {
  dismissCookieConsent,
  selectCityFromOnboardingSearch,
} from "./helpers";

const test = base.extend<{ projectId: string }>({
  projectId: async ({ request }, runTest) => {
    const response = await request.post(
      `/api/v1/organizations/${DEFAULT_ORGANIZATION_ID}/projects/`,
      {
        data: {
          name: `Onboarding ${crypto.randomUUID()}`,
          description: "City onboarding test",
          cityCountLimit: 1,
        },
      },
    );
    await expect(response).toBeOK();
    const { projectId } = await response.json();
    await runTest(projectId);
    // Deleting this test's project also removes any city its wizard saved.
    await expect(
      await request.delete(`/api/v1/projects/${projectId}/`),
    ).toBeOK();
  },
});

test("City Onboarding", async ({ page }) => {
  test.setTimeout(120000);

  /** "should display the onboarding start page" */
  {
    await page.goto(`/en/cities/onboarding/`);

    await expect(page).toHaveTitle(/CityCatalyst/i);

    const startPageTitle = page.getByTestId(/start-page-title/i);
    await expect(startPageTitle).toHaveText("Welcome to CityCatalyst");

    const mainHeading = page.getByTestId(/start-page-heading/i);
    await expect(mainHeading).toHaveText(
      /Let's start with information about your city/i,
    );

    const description = page.getByTestId(/start-page-description/i);
    await expect(description).toHaveText(
      /In this step, choose a city to include in your project and provide relevant details that wil be used later./i,
    );

    await dismissCookieConsent(page);

    const startButton = page.getByRole("button", { name: /Get Started/i });
    await expect(startButton).toBeVisible();
    await startButton.click();
  }

  /** "Step 1 – Select city" */
  {
    await page.waitForURL("**/cities/onboarding/setup/");

    await selectCityFromOnboardingSearch(page, "Chicago");

    await expect(page.getByTestId("selected-city-area")).toBeVisible({
      timeout: 30000,
    });

    const continueButton = page
      .getByRole("button", { name: /^Continue$/ })
      .last();
    await expect(continueButton).toBeEnabled({ timeout: 30000 });
    await continueButton.click();
  }

  /** "Step 2 – Invite collaborators (skip) completes onboarding" */
  {
    await expect(page.getByTestId("invite-collaborators-step")).toBeVisible({
      timeout: 15000,
    });
    await page.getByRole("button", { name: /Skip this step/i }).click();

    // Wizard exits onto the "all set up" done screen -- city onboarding no
    // longer creates an inventory as part of this flow (CC-612).
    await page.waitForURL(/\/cities\/onboarding\/done/, { timeout: 30000 });
    await expect(page.getByTestId("done-heading")).toBeVisible({
      timeout: 15000,
    });
  }
});

test("a corrected city is saved once and becomes the invite and dashboard target", async ({
  page,
  projectId,
}) => {
  test.setTimeout(120000);
  // Use distinct city search results without depending on the external gazetteer.
  const suffix = crypto.randomUUID().slice(0, 8);
  const original = `City A ${suffix}`;
  const corrected = `City B ${suffix}`;
  await page.route(/\/search\/city\/?\?q=/, (route) => {
    const name = new URL(route.request().url()).searchParams.get("q");
    return route.fulfill({
      json: {
        data: [
          { name, actor_id: `ZZ ${name}`, type: "city", root_path_geo: [] },
        ],
      },
    });
  });
  await page.route(/\/actor\//, (route) =>
    route.fulfill({ json: { data: {} } }),
  );
  await page.route(/\/boundary\/?$/, (route) =>
    route.fulfill({
      json: {
        area: 1,
        data: { type: "FeatureCollection", features: [] },
      },
    }),
  );

  let attempts = 0;
  const saves: string[] = [];
  await page.route(/\/api\/v1\/city\/?$/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    attempts++;
    saves.push(route.request().postDataJSON().name);
    if (attempts === 1) return route.fulfill({ status: 503, json: {} });
    return route.continue();
  });
  const invites: { cityIds: string[]; projectId: string }[] = [];
  await page.route(/\/user\/invites\/?$/, (route) => {
    invites.push(route.request().postDataJSON());
    if (invites.length === 1) return route.fulfill({ status: 503, json: {} });
    return route.fulfill({ json: { success: true, inviteUrls: {} } });
  });
  // The wizard input is server-rendered before its form handlers are attached.
  await Promise.all([
    page.waitForResponse(
      (res) => /\/api\/v1\/user\/?$/.test(res.url()) && res.ok(),
    ),
    page.goto(`/en/cities/onboarding/setup/?project=${projectId}`),
  ]);
  await dismissCookieConsent(page);
  const select = async (name: string) => {
    await page.getByTestId("setup-city-input").fill(name);
    await page.locator(".group").getByText(name, { exact: true }).click();
  };
  const next = page.getByRole("button", { name: /^Continue$/i });
  await select(original);
  await next.click();
  await expect(page.getByTestId("invite-collaborators-step")).toContainText(
    original,
  );
  await page.getByRole("button", { name: "Go back" }).click();
  await select(corrected);
  await next.click();
  await expect(page.getByTestId("invite-collaborators-step")).toContainText(
    corrected,
  );
  expect(saves).toEqual([]);
  await page.getByPlaceholder(/email/i).fill("journey-test@example.invalid");
  await page.getByRole("button", { name: /add member/i }).click();
  await next.click();
  const saveError = page.getByRole("status", { name: /failed to add city/i });
  await saveError.getByRole("button", { name: "Dismiss notification" }).click();
  expect(invites).toHaveLength(0);
  await next.evaluate((button: HTMLButtonElement) => {
    button.click();
    button.click();
  });
  const inviteError = page.getByRole("status", {
    name: /failed to send invitations/i,
  });
  await inviteError
    .getByRole("button", { name: "Dismiss notification" })
    .click();
  await expect(page.getByRole("button", { name: "Go back" })).toBeDisabled();
  await next.click();
  await expect(page.getByTestId("done-heading")).toBeVisible();
  expect(saves).toEqual([corrected, corrected]);
  const params = new URL(page.url()).searchParams;
  const cityId = params.get("cityId");
  const saved = await (
    await page.request.get(`/api/v1/city/${cityId}/`)
  ).json();
  expect(saved.data.name).toBe(corrected);
  expect(params.get("project")).toBe(saved.data.projectId);
  expect(saved.data.projectId).toBe(projectId);
  expect(invites).toHaveLength(2);
  for (const invite of invites) {
    expect(invite).toMatchObject({
      cityIds: [cityId],
      projectId: saved.data.projectId,
    });
  }
  await expect(
    page.getByRole("link").filter({ has: page.getByTestId("check-dashboard") }),
  ).toHaveAttribute("href", new RegExp(`/cities/${cityId}/?$`));
  await page.getByTestId("add-new-city").click();
  await expect(page).toHaveURL(
    new RegExp(`/onboarding/setup/?.*project=${projectId}$`),
  );
});
