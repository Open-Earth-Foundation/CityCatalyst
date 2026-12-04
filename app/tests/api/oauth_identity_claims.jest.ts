import { db } from "@/models";
import IdentityClaimsService from "@/backend/oauth/IdentityClaimsService";
import {
  afterEach,
  beforeAll,
  afterAll,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { randomUUID } from "node:crypto";
import { setupTests, teardownTests } from "../helpers";
import { cases } from "../helpers/cases";

// The three routes that lead to an organization are stubbed, so the test
// checks the merging logic without building a tenant tree in the database.
describe("IdentityClaimsService.orgIdsForUser", () => {
  const userId = randomUUID();
  const orgA = "aaaaaaaa-0000-4000-8000-000000000001";
  const orgB = "bbbbbbbb-0000-4000-8000-000000000002";
  const orgC = "cccccccc-0000-4000-8000-000000000003";

  beforeAll(async () => {
    setupTests();
    await db.initialize();
  });

  function restoreStubs() {
    jest.restoreAllMocks();
  }

  afterEach(restoreStubs);

  afterAll(async () => {
    teardownTests();
    await db.sequelize?.close();
  });

  function stub(
    orgAdmins: unknown[],
    projectAdmins: unknown[],
    cityUsers: unknown[],
  ) {
    jest
      .spyOn(db.models.OrganizationAdmin, "findAll")
      .mockResolvedValue(orgAdmins as never);
    jest
      .spyOn(db.models.ProjectAdmin, "findAll")
      .mockResolvedValue(projectAdmins as never);
    jest
      .spyOn(db.models.CityUser, "findAll")
      .mockResolvedValue(cityUsers as never);
  }

  it(
    "merges the organizations reached through admin roles, projects and cities",
    () =>
      cases(
        {
          "combines the three routes, without duplicates, sorted": async () => {
            stub(
              [{ organizationId: orgC }, { organizationId: orgA }],
              [
                { project: { organizationId: orgB } },
                { project: { organizationId: orgA } },
              ],
              [{ city: { project: { organizationId: orgB } } }],
            );
            expect(await IdentityClaimsService.orgIdsForUser(userId)).toEqual([
              orgA,
              orgB,
              orgC,
            ]);
          },
          "skips cities and projects that have no organization": async () => {
            stub(
              [],
              [{ project: null }, { project: { organizationId: null } }],
              [{ city: null }, { city: { project: null } }],
            );
            expect(await IdentityClaimsService.orgIdsForUser(userId)).toEqual(
              [],
            );
          },
        },
        { reset: restoreStubs },
      ),
    30_000,
  );
});

describe("IdentityClaimsService.forUser", () => {
  beforeAll(async () => {
    setupTests();
    await db.initialize();
  });

  afterAll(async () => {
    teardownTests();
    await db.sequelize?.close();
  });

  it(
    "builds claims only from what a known user has",
    () =>
      cases({
        "throws 404 for an unknown user": async () => {
          await expect(
            IdentityClaimsService.forUser(randomUUID()),
          ).rejects.toMatchObject({ statusCode: 404 });
        },
        "leaves out email and name a user does not have": async () => {
          const userId = randomUUID();
          await db.models.User.create({ userId });
          try {
            expect(await IdentityClaimsService.forUser(userId)).toEqual({
              sub: userId,
              org_ids: [],
            });
          } finally {
            await db.models.User.destroy({ where: { userId } });
          }
        },
      }),
    30_000,
  );
});
