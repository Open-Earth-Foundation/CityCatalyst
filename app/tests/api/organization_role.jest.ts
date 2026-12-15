import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import { db } from "@/models";
import { Auth, AppSession } from "@/lib/auth";
import { InviteStatus, OrganizationRole, Roles } from "@/util/types";
import {
  expectStatusCode,
  mockRequest,
  setupTests,
  testUserID,
} from "../helpers";
import { randomUUID } from "node:crypto";

jest.unstable_mockModule("@/modules/shared/mail", () => ({
  sendEmail: jest.fn(async () => undefined),
}));
const { PATCH: promoteToOrgAdmin } =
  await import("@/app/api/v1/organizations/[organization]/role/route");

const orgBAdminSession: AppSession = {
  user: { id: testUserID, role: Roles.User },
  expires: "1h",
};

describe("Organization role API", () => {
  const orgAId = randomUUID();
  const orgBId = randomUUID();
  const projectAId = randomUUID();
  const projectBId = randomUUID();
  const cityAId = randomUUID();
  const cityBId = randomUUID();
  const promotedUserId = randomUUID();
  const promotedEmail = "org-role-promoted@example.com";
  const invitedEmail = "org-role-invited@example.com";
  const resendEmail = "org-role-resend@example.com";
  const bystanderEmail = "org-role-bystander@example.com";

  const params = (organization: string) => ({
    params: Promise.resolve({ organization }),
  });

  const createCityInvite = (cityId: string, email: string) =>
    db.models.CityInvite.create({
      id: randomUUID(),
      cityId,
      email,
      invitingUserId: testUserID,
      status: InviteStatus.PENDING,
    });

  beforeAll(async () => {
    setupTests();
    await db.initialize();
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(orgBAdminSession);
    await db.models.User.upsert({ userId: testUserID, name: "TEST_USER" });
    await db.models.User.create({
      userId: promotedUserId,
      name: "org-role-promoted",
      email: promotedEmail,
    });

    for (const [organizationId, name] of [
      [orgAId, "org-role-org-a"],
      [orgBId, "org-role-org-b"],
    ]) {
      await db.models.Organization.create({
        organizationId,
        name,
        contactEmail: `${name}@example.com`,
        active: true,
      });
    }
    for (const [projectId, organizationId, name] of [
      [projectAId, orgAId, "org-role-project-a"],
      [projectBId, orgBId, "org-role-project-b"],
    ]) {
      await db.models.Project.create({
        description: "org-role",
        projectId,
        organizationId,
        name,
        cityCountLimit: 5,
      });
    }
    for (const [cityId, projectId, name] of [
      [cityAId, projectAId, "org-role-city-a"],
      [cityBId, projectBId, "org-role-city-b"],
    ]) {
      await db.models.City.create({ cityId, name, projectId });
    }
    await db.models.OrganizationAdmin.create({
      organizationAdminId: randomUUID(),
      organizationId: orgBId,
      userId: testUserID,
    });
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    await db.models.CityInvite.destroy({
      where: {
        email: [promotedEmail, invitedEmail, resendEmail, bystanderEmail],
      },
    });
    await db.models.CityUser.destroy({ where: { userId: promotedUserId } });
    await db.models.OrganizationInvite.destroy({
      where: { organizationId: [orgAId, orgBId] },
    });
    await db.models.OrganizationAdmin.destroy({
      where: { organizationId: [orgAId, orgBId] },
    });
    await db.models.User.destroy({ where: { userId: promotedUserId } });
    await db.models.City.destroy({ where: { cityId: [cityAId, cityBId] } });
    await db.models.Project.destroy({
      where: { projectId: [projectAId, projectBId] },
    });
    await db.models.Organization.destroy({
      where: { organizationId: [orgAId, orgBId] },
    });
    if (db.sequelize) await db.sequelize.close();
  });

  it("only removes city access inside the organization when promoting a user", async () => {
    for (const cityId of [cityAId, cityBId]) {
      await db.models.CityUser.create({
        cityUserId: randomUUID(),
        userId: promotedUserId,
        cityId,
      });
      await createCityInvite(cityId, promotedEmail);
    }
    await createCityInvite(cityBId, bystanderEmail);

    const res = await promoteToOrgAdmin(
      mockRequest({ contactEmail: promotedEmail }),
      params(orgBId),
    );
    await expectStatusCode(res, 200);

    const cityUsers = await db.models.CityUser.findAll({
      where: { userId: promotedUserId },
    });
    expect(cityUsers.map((cityUser) => cityUser.cityId)).toEqual([cityAId]);
    const cityInvites = await db.models.CityInvite.findAll({
      where: { email: promotedEmail },
    });
    expect(cityInvites.map((invite) => invite.cityId)).toEqual([cityAId]);
    const bystanderInvites = await db.models.CityInvite.findAll({
      where: { email: bystanderEmail },
    });
    expect(bystanderInvites.map((invite) => invite.cityId)).toEqual([cityBId]);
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
          organizationId: orgBId,
          role: OrganizationRole.ORG_ADMIN,
          status: InviteStatus.PENDING,
        });
      }
      for (const cityId of [cityAId, cityBId]) {
        await createCityInvite(cityId, email);
      }

      const res = await promoteToOrgAdmin(
        mockRequest({ contactEmail: email }),
        params(orgBId),
      );
      await expectStatusCode(res, 200);

      const cityInvites = await db.models.CityInvite.findAll({
        where: { email },
      });
      expect(cityInvites.map((invite) => invite.cityId)).toEqual([cityAId]);
    },
  );
});
