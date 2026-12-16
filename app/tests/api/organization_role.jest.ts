import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import { db } from "@/models";
import { Auth } from "@/lib/auth";
import { InviteStatus, OrganizationRole, Roles } from "@/util/types";
import { expectStatusCode, mockRequest, setupTests } from "../helpers";
import {
  createTestData,
  cleanupTestData,
  type TestData,
} from "../helpers/testDataCreationHelper";
import { randomUUID } from "node:crypto";

jest.unstable_mockModule("@/modules/shared/mail", () => ({
  sendEmail: jest.fn(async () => undefined),
}));
const { PATCH: promoteToOrgAdmin } =
  await import("@/app/api/v1/organizations/[organization]/role/route");

describe("Organization role API", () => {
  let orgA: TestData;
  let orgB: TestData;
  const promotedEmail = "org-role-promoted@example.com";
  const invitedEmail = "org-role-invited@example.com";
  const resendEmail = "org-role-resend@example.com";
  const bystanderEmail = "org-role-bystander@example.com";

  const promote = (contactEmail: string) =>
    promoteToOrgAdmin(mockRequest({ contactEmail }), {
      params: Promise.resolve({ organization: orgB.organizationId }),
    });

  const invitedCities = async (email: string) =>
    (await db.models.CityInvite.findAll({ where: { email } })).map(
      (invite) => invite.cityId,
    );

  const createCityInvite = (cityId: string, email: string) =>
    db.models.CityInvite.create({
      id: randomUUID(),
      cityId,
      email,
      invitingUserId: orgB.userId,
      status: InviteStatus.PENDING,
    });

  beforeAll(async () => {
    setupTests();
    await db.initialize();
    orgA = await createTestData({ userEmail: promotedEmail });
    orgB = await createTestData({ userEmail: "org-role-admin@example.com" });
    jest.spyOn(Auth, "getServerSession").mockResolvedValue({
      user: { id: orgB.userId, role: Roles.User },
      expires: "1h",
    });
    await db.models.OrganizationAdmin.create({
      organizationAdminId: randomUUID(),
      organizationId: orgB.organizationId,
      userId: orgB.userId,
    });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await db.models.CityInvite.destroy({
      where: {
        email: [promotedEmail, invitedEmail, resendEmail, bystanderEmail],
      },
    });
    await db.models.CityUser.destroy({ where: { userId: orgA.userId } });
    await db.models.OrganizationInvite.destroy({
      where: { organizationId: [orgA.organizationId, orgB.organizationId] },
    });
    await db.models.OrganizationAdmin.destroy({
      where: { organizationId: [orgA.organizationId, orgB.organizationId] },
    });
    await cleanupTestData(orgA);
    await cleanupTestData(orgB);
    if (db.sequelize) await db.sequelize.close();
  });

  it("only removes city access inside the organization when promoting a user", async () => {
    for (const cityId of [orgA.cityId, orgB.cityId]) {
      await db.models.CityUser.create({
        cityUserId: randomUUID(),
        userId: orgA.userId,
        cityId,
      });
      await createCityInvite(cityId, promotedEmail);
    }
    await createCityInvite(orgB.cityId, bystanderEmail);

    await expectStatusCode(await promote(promotedEmail), 200);

    const cityUsers = await db.models.CityUser.findAll({
      where: { userId: orgA.userId },
    });
    expect(cityUsers.map((cityUser) => cityUser.cityId)).toEqual([orgA.cityId]);
    expect(await invitedCities(promotedEmail)).toEqual([orgA.cityId]);
    expect(await invitedCities(bystanderEmail)).toEqual([orgB.cityId]);
  });

  it.each([
    ["creating", invitedEmail],
    ["resending", resendEmail],
  ])(
    "only removes city invites inside the organization when %s an invitation",
    async (action, email) => {
      if (action === "resending") {
        await db.models.OrganizationInvite.create({
          id: randomUUID(),
          email,
          organizationId: orgB.organizationId,
          role: OrganizationRole.ORG_ADMIN,
          status: InviteStatus.PENDING,
        });
      }
      for (const cityId of [orgA.cityId, orgB.cityId]) {
        await createCityInvite(cityId, email);
      }

      await expectStatusCode(await promote(email), 200);
      expect(await invitedCities(email)).toEqual([orgA.cityId]);
    },
  );
});
