import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { randomUUID } from "node:crypto";
import { GET as getPrivateDashboard } from "@/app/api/v1/city/[city]/dashboard/route";
import { GET as getClimateRisk } from "@/app/api/v1/city/[city]/modules/ccra/dashboard/route";
import { GET as getPublicDashboard } from "@/app/api/v1/public/city/[cityId]/dashboard/route";
import { ModuleDashboardService } from "@/backend/ModuleDashboardService";
import { ModuleService } from "@/backend/ModuleService";
import { Modules } from "@/util/constants";
import { Auth } from "@/lib/auth";
import { db } from "@/models";
import { Roles } from "@/util/types";
import {
  createRequest,
  expectStatusCode,
  mockRequest,
  setupTests,
  teardownTests,
} from "../helpers";
import {
  cleanupTestData,
  createTestData,
  type TestData,
} from "../helpers/testDataCreationHelper";

describe("city dashboard access and response", () => {
  let target: TestData;
  let other: TestData;
  const member = randomUUID();
  const projectOwner = randomUUID();
  const organizationOwner = randomUUID();
  const outsider = randomUUID();
  const publicInventoryId = randomUUID();
  const privateInventoryId = randomUUID();
  const themeId = randomUUID();
  const themeKey = `dashboard-test-${themeId}`;

  beforeAll(async () => {
    setupTests();
    await db.initialize();
    target = await createTestData();
    await db.models.City.update(
      {
        shape: { type: "Point", coordinates: [12, 34] },
        area: 12345,
        region: "Fixture region",
        regionLocode: "XX-REG",
      },
      { where: { cityId: target.cityId } },
    );
    other = await createTestData();
    // A project owner in the same organization must still be scoped to their project.
    await db.models.Project.update(
      { organizationId: target.organizationId },
      { where: { projectId: other.projectId } },
    );
    await db.models.User.bulkCreate(
      [member, projectOwner, organizationOwner, outsider].map((userId) => ({
        userId,
        name: "Dashboard test user",
      })),
    );
    await db.models.CityUser.bulkCreate([
      { cityUserId: randomUUID(), cityId: target.cityId, userId: member },
      { cityUserId: randomUUID(), cityId: other.cityId, userId: outsider },
    ]);
    await db.models.ProjectAdmin.bulkCreate([
      {
        projectAdminId: randomUUID(),
        projectId: target.projectId,
        userId: projectOwner,
      },
      {
        projectAdminId: randomUUID(),
        projectId: other.projectId,
        userId: outsider,
      },
    ]);
    await db.models.OrganizationAdmin.create({
      organizationAdminId: randomUUID(),
      organizationId: target.organizationId,
      userId: organizationOwner,
    });
    await db.models.Theme.create({
      themeId,
      themeKey,
      primaryColor: "#123456",
      lastUpdated: new Date(),
    });
    await db.models.Organization.update(
      { logoUrl: "/test-dashboard-logo.svg", themeId },
      { where: { organizationId: target.organizationId } },
    );
    await db.models.Inventory.bulkCreate([
      {
        inventoryId: privateInventoryId,
        cityId: target.cityId,
        year: 2024,
        isPublic: false,
      },
      {
        inventoryId: publicInventoryId,
        cityId: target.cityId,
        year: 2023,
        isPublic: true,
      },
    ]);
  });

  afterAll(async () => {
    jest.restoreAllMocks();
    teardownTests();
    await db.models.Inventory.destroy({
      where: { inventoryId: [privateInventoryId, publicInventoryId] },
    });
    await db.models.CityUser.destroy({ where: { userId: [member, outsider] } });
    await db.models.ProjectAdmin.destroy({
      where: { userId: [projectOwner, outsider] },
    });
    await db.models.OrganizationAdmin.destroy({
      where: { userId: organizationOwner },
    });
    if (other) await cleanupTestData(other);
    if (target) await cleanupTestData(target);
    await db.models.Theme.destroy({ where: { themeId } });
    await db.models.User.destroy({
      where: { userId: [member, projectOwner, organizationOwner, outsider] },
    });
    await db.sequelize?.close();
  });

  beforeEach(() => {
    jest
      .spyOn(ModuleDashboardService, "getGHGIDashboardData")
      .mockResolvedValue({ year: 2024 });
    jest
      .spyOn(ModuleDashboardService, "getHIAPDashboardData")
      .mockResolvedValue({ mitigation: { rankedActions: [] } });
    jest
      .spyOn(ModuleDashboardService, "getCCRADashboardData")
      .mockImplementation(async (_cityId, inventory) => ({
        inventoryId: inventory.inventoryId,
        topRisks: [],
      }));
  });

  function authenticate(id: string, role: Roles = Roles.User) {
    jest.spyOn(Auth, "getServerSession").mockResolvedValue({
      user: { id, role },
      expires: "2099-01-01",
    });
  }

  function privateDashboard(
    searchParams?: Record<string, string>,
    city = target.cityId,
  ) {
    const url = new URL(`http://localhost:3000/api/v1/city/${city}/dashboard/`);
    url.search = new URLSearchParams(searchParams).toString();
    return getPrivateDashboard(createRequest(url.toString()), {
      params: Promise.resolve({ city }),
    });
  }

  function climateRisk(inventoryId = "latest", city = target.cityId) {
    const url = new URL(
      `http://localhost:3000/api/v1/city/${city}/modules/ccra/dashboard/`,
    );
    url.searchParams.set("inventoryId", inventoryId);
    return getClimateRisk(createRequest(url.toString()), {
      params: Promise.resolve({ city }),
    });
  }

  it.each([
    ["city member", member, Roles.User],
    ["project owner", projectOwner, Roles.User],
    ["organization owner", organizationOwner, Roles.User],
    ["system admin", outsider, Roles.Admin],
  ] as const)(
    "returns consolidated widgets and branding for a %s",
    async (_label, id, role) => {
      authenticate(id, role);
      const response = await privateDashboard();
      await expectStatusCode(response, 200);
      const { data } = await response.json();
      expect(
        data.inventories.map(
          (inventory: { inventoryId: string }) => inventory.inventoryId,
        ),
      ).toEqual([privateInventoryId, publicInventoryId]);
      expect(data.widgets).toEqual({
        ghgi: { year: 2024 },
        hiap: { mitigation: { rankedActions: [] } },
        ccra: { inventoryId: privateInventoryId, topRisks: [] },
      });
      expect(data.organization).toMatchObject({
        organizationId: target.organizationId,
        logoUrl: "/test-dashboard-logo.svg",
        theme: { themeId, themeKey },
      });
      expect(Date.parse(data.organization.created)).toBeGreaterThan(0);
      expect(Date.parse(data.organization.last_updated)).toBeGreaterThan(0);
      expect(Date.parse(data.city.created)).toBeGreaterThan(0);
      expect(Date.parse(data.city.last_updated)).toBeGreaterThan(0);
      const storedCity = await db.models.City.findByPk(target.cityId);
      expect(data.city).toMatchObject({
        shape: storedCity!.shape,
        area: storedCity!.area,
        region: "Fixture region",
        regionLocode: "XX-REG",
      });
      expect(data.city).not.toHaveProperty("users");
      expect(data.city).not.toHaveProperty("canRead");
      expect(data.city.project.organization).toEqual({
        organizationId: target.organizationId,
        name: data.organization.name,
        logoUrl: data.organization.logoUrl,
        active: true,
        theme: { themeKey },
      });
    },
  );

  it("can omit climate risk data for the signed-in page", async () => {
    authenticate(member);
    const response = await privateDashboard({ deferCcra: "true" });
    await expectStatusCode(response, 200);
    expect((await response.json()).data.widgets.ccra).toBeNull();
    expect(ModuleDashboardService.getCCRADashboardData).not.toHaveBeenCalled();
  });

  it("keeps the empty city response and its project branding", async () => {
    authenticate(outsider);
    const response = await privateDashboard(undefined, other.cityId);
    await expectStatusCode(response, 200);
    const { data } = await response.json();
    expect(data.inventories).toEqual([]);
    expect(data.organization).toBeNull();
    expect(data.widgets).toEqual({ ghgi: null, hiap: null, ccra: null });
    expect(data.city.project.organization.theme).toEqual({ themeKey });
  });

  it("denies private dashboard access to a member and owner of another project in the same organization", async () => {
    authenticate(outsider);
    await expectStatusCode(await privateDashboard(), 403);
  });

  it("returns not found for a missing city", async () => {
    authenticate(member);
    await expectStatusCode(
      await privateDashboard(undefined, randomUUID()),
      404,
    );
  });

  it("returns the same climate risks and metadata as the explicit latest inventory", async () => {
    authenticate(member);
    const latest = await climateRisk();
    const explicit = await climateRisk(privateInventoryId);
    await expectStatusCode(latest, 200);
    await expectStatusCode(explicit, 200);
    const body = await latest.json();
    expect(body).toEqual(await explicit.json());
    expect(body.metadata).toEqual({
      cityId: target.cityId,
      inventoryId: privateInventoryId,
      year: 2024,
      moduleId: Modules.CCRA.id,
    });
  });

  it("reports an authorized inventory-free city without fetching climate risks", async () => {
    authenticate(outsider);
    const response = await climateRisk("latest", other.cityId);
    await expectStatusCode(response, 200);
    expect(await response.json()).toEqual({
      data: null,
      metadata: {
        cityId: other.cityId,
        inventoryId: null,
        year: null,
        moduleId: Modules.CCRA.id,
      },
    });
    expect(ModuleDashboardService.getCCRADashboardData).not.toHaveBeenCalled();
  });

  it("scopes latest climate risks to the requested city", async () => {
    authenticate(outsider);
    await expectStatusCode(await climateRisk(), 403);
    authenticate(member);
    await expectStatusCode(await climateRisk("latest", other.cityId), 403);
    await expectStatusCode(
      await climateRisk(publicInventoryId, other.cityId),
      400,
    );
    expect(ModuleDashboardService.getCCRADashboardData).not.toHaveBeenCalled();
  });

  it("requires climate-risk module access for the latest inventory", async () => {
    authenticate(member);
    jest.mocked(ModuleDashboardService.getCCRADashboardData).mockRestore();
    const moduleAccess = jest
      .spyOn(ModuleService, "hasModuleAccess")
      .mockResolvedValue(false);
    try {
      await expectStatusCode(await climateRisk(), 403);
      expect(moduleAccess).toHaveBeenCalledWith(
        target.projectId,
        Modules.CCRA.id,
      );
    } finally {
      moduleAccess.mockRestore();
    }
  });

  it("requires sign-in for the private endpoint and only exposes published inventories on the public endpoint", async () => {
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(null);
    await expectStatusCode(await privateDashboard(), 401);
    await expectStatusCode(await climateRisk(), 401);
    const response = await getPublicDashboard(mockRequest(), {
      params: Promise.resolve({ cityId: target.cityId }),
    });
    await expectStatusCode(response, 200);
    const { data } = await response.json();
    expect(
      data.inventories.map(
        (inventory: { inventoryId: string }) => inventory.inventoryId,
      ),
    ).toEqual([publicInventoryId]);
    expect(data.widgets.ccra.inventoryId).toBe(publicInventoryId);
  });
});
