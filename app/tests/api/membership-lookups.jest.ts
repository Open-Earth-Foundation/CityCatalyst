import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import { randomUUID } from "node:crypto";
import { db } from "@/models";
import UserService from "@/backend/UserService";
import { ProjectService } from "@/backend/ProjectsService";
import { GET as getCity } from "@/app/api/v1/city/[city]/route";
import { GET as getUserOrganizations } from "@/app/api/v1/user/organizations/route";
import { AppSession, Auth } from "@/lib/auth";
import { OrganizationRole, Roles } from "@/util/types";
import { mockRequest, setupTests } from "../helpers";
import {
  cleanupTestData,
  createTestData,
  TestData,
} from "../helpers/testDataCreationHelper";

const session = (userId: string, role: Roles = Roles.User): AppSession => ({
  user: { id: userId, role },
  expires: "1h",
});

const statusOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 200;
  } catch (error) {
    return (error as { status?: number }).status;
  }
};

describe("membership lookups", () => {
  let orgA: TestData;
  let orgB: TestData;
  const collaboratorId = randomUUID();
  const orgAdminId = randomUUID();
  const projectAdminId = randomUUID();
  const outsiderId = randomUUID();
  const systemAdminId = randomUUID();
  // org admin of B, project admin in A, collaborator in A and B
  const mixedUserId = randomUUID();
  const privateInventoryId = randomUUID();
  const publicInventoryId = randomUUID();
  const prevGetServerSession = Auth.getServerSession;

  beforeAll(async () => {
    setupTests();
    await db.initialize();
    orgA = await createTestData({ organizationName: "Membership A" });
    orgB = await createTestData({ organizationName: "Membership B" });

    await db.models.User.bulkCreate([
      {
        userId: collaboratorId,
        name: "Collaborator",
        passwordHash: "not-a-real-hash",
      },
      { userId: orgAdminId, name: "Org admin" },
      { userId: projectAdminId, name: "Project admin" },
      { userId: outsiderId, name: "Outsider" },
      { userId: systemAdminId, name: "System admin" },
      { userId: mixedUserId, name: "Mixed" },
    ]);
    const cityA = await db.models.City.findByPk(orgA.cityId);
    const cityB = await db.models.City.findByPk(orgB.cityId);
    await cityA!.addUser(collaboratorId);
    await cityA!.addUser(mixedUserId);
    await cityB!.addUser(mixedUserId);
    await db.models.OrganizationAdmin.bulkCreate([
      {
        organizationAdminId: randomUUID(),
        organizationId: orgA.organizationId,
        userId: orgAdminId,
      },
      {
        organizationAdminId: randomUUID(),
        organizationId: orgB.organizationId,
        userId: mixedUserId,
      },
    ]);
    await db.models.ProjectAdmin.bulkCreate([
      {
        projectAdminId: randomUUID(),
        projectId: orgA.projectId,
        userId: projectAdminId,
      },
      {
        projectAdminId: randomUUID(),
        projectId: orgA.projectId,
        userId: mixedUserId,
      },
    ]);
    await db.models.Inventory.bulkCreate([
      {
        inventoryId: privateInventoryId,
        inventoryName: "Private",
        year: 2022,
        cityId: orgA.cityId,
      },
      {
        inventoryId: publicInventoryId,
        inventoryName: "Public",
        year: 2021,
        cityId: orgA.cityId,
        isPublic: true,
      },
    ]);
  });

  afterAll(async () => {
    Auth.getServerSession = prevGetServerSession;
    await db.models.ProjectAdmin.destroy({
      where: { userId: [projectAdminId, mixedUserId] },
    });
    await db.models.OrganizationAdmin.destroy({
      where: { userId: [orgAdminId, mixedUserId] },
    });
    await cleanupTestData(orgA);
    await cleanupTestData(orgB);
    await db.models.User.destroy({
      where: {
        userId: [
          collaboratorId,
          orgAdminId,
          projectAdminId,
          outsiderId,
          systemAdminId,
          mixedUserId,
        ],
      },
    });
    if (db.sequelize) await db.sequelize.close();
  });

  describe("findUserCity", () => {
    it("keeps the role outcomes", async () => {
      const find = (s: AppSession | null) =>
        statusOf(UserService.findUserCity(orgA.cityId, s));
      expect(await find(session(collaboratorId))).toBe(200);
      expect(await find(session(orgAdminId))).toBe(200);
      expect(await find(session(projectAdminId))).toBe(200);
      expect(await find(session(systemAdminId, Roles.Admin))).toBe(200);
      expect(await find(session(outsiderId))).toBe(401);
      expect(await find(null)).toBe(401);
      expect(
        await statusOf(
          UserService.findUserCity(orgB.cityId, session(orgAdminId)),
        ),
      ).toBe(401);
    });

    it("loads only member ids", async () => {
      const city = await UserService.findUserCity(
        orgA.cityId,
        session(orgAdminId),
      );
      const users = city.toJSON().users as Record<string, unknown>[];
      expect(users.map((u) => Object.keys(u))).toEqual([
        ["userId"],
        ["userId"],
      ]);
    });

    it("answers a member from the loaded city alone", async () => {
      const querySpy = jest.spyOn(db.sequelize!, "query");
      try {
        await UserService.findUserCity(orgA.cityId, session(collaboratorId));
        expect(querySpy).toHaveBeenCalledTimes(1);
      } finally {
        querySpy.mockRestore();
      }
    });
  });

  describe("findUserInventory", () => {
    it("keeps the role outcomes", async () => {
      const find = (
        s: AppSession | null,
        inventoryId = privateInventoryId,
        isReadOnly = false,
      ) =>
        statusOf(UserService.findUserInventory(inventoryId, s, [], isReadOnly));
      expect(await find(session(collaboratorId))).toBe(200);
      expect(await find(session(orgAdminId))).toBe(200);
      expect(await find(session(projectAdminId))).toBe(200);
      expect(await find(session(systemAdminId, Roles.Admin))).toBe(200);
      expect(await find(session(outsiderId))).toBe(401);
      expect(await find(null)).toBe(401);
      expect(await find(null, publicInventoryId, true)).toBe(200);
      expect(await find(null, publicInventoryId)).toBe(401);
      expect(await find(session(outsiderId), publicInventoryId, true)).toBe(
        200,
      );
      expect(await find(session(outsiderId), publicInventoryId)).toBe(401);
      expect(await find(session(outsiderId), randomUUID())).toBe(404);
    });

    it("does not serialise member credentials", async () => {
      const inventory = await UserService.findUserInventory(
        privateInventoryId,
        session(collaboratorId),
      );
      const json = JSON.stringify(inventory.toJSON());
      expect(json).not.toContain("passwordHash");
      expect(json).not.toContain("not-a-real-hash");
      expect(json).toContain(collaboratorId);
    });
  });

  it("GET /city/{city} returns the city without its members", async () => {
    Auth.getServerSession = jest.fn(() =>
      Promise.resolve(session(collaboratorId)),
    );
    const res = await getCity(mockRequest(), {
      params: Promise.resolve({ city: orgA.cityId }),
    });
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.cityId).toBe(orgA.cityId);
    expect(data.project.organization.organizationId).toBe(orgA.organizationId);
    expect(data).not.toHaveProperty("users");
  });

  it("GET /user/organizations keeps role precedence and order", async () => {
    Auth.getServerSession = jest.fn(() =>
      Promise.resolve(session(mixedUserId)),
    );
    const res = await getUserOrganizations(mockRequest(), {
      params: Promise.resolve({}),
    });
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data).toEqual([
      {
        organizationId: orgB.organizationId,
        name: "Membership B",
        role: OrganizationRole.ORG_ADMIN,
      },
      {
        organizationId: orgA.organizationId,
        name: "Membership A",
        role: OrganizationRole.ADMIN,
      },
    ]);

    Auth.getServerSession = jest.fn(() =>
      Promise.resolve(session(collaboratorId)),
    );
    const collaboratorRes = await getUserOrganizations(mockRequest(), {
      params: Promise.resolve({}),
    });
    expect((await collaboratorRes.json()).data).toEqual([
      {
        organizationId: orgA.organizationId,
        name: "Membership A",
        role: OrganizationRole.COLLABORATOR,
      },
    ]);
  });

  it("fetchUserProjects returns each membership's projects and cities", async () => {
    const cityKeys = [
      "cityId",
      "country",
      "countryLocode",
      "inventories",
      "locode",
      "name",
      "region",
      "regionLocode",
    ];

    const collaboratorProjects =
      await ProjectService.fetchUserProjects(collaboratorId);
    expect(collaboratorProjects.map((p) => p.projectId)).toEqual([
      orgA.projectId,
    ]);
    const [city] = collaboratorProjects[0].cities;
    expect(Object.keys(city).sort()).toEqual(cityKeys);
    expect(city.cityId).toBe(orgA.cityId);
    expect(
      (city.inventories as unknown as { inventoryId: string }[])
        .map((inventory) => inventory.inventoryId)
        .sort(),
    ).toEqual([privateInventoryId, publicInventoryId].sort());

    // project admin of A first, then the projects of B (org admin); the
    // city memberships add nothing new
    const mixedProjects = await ProjectService.fetchUserProjects(mixedUserId);
    expect(mixedProjects.map((p) => p.projectId)).toEqual([
      orgA.projectId,
      orgB.projectId,
    ]);
    expect(mixedProjects[1].organizationId).toBe(orgB.organizationId);
  });
});
