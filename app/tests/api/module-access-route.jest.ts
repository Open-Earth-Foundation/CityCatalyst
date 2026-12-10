import { db } from "@/models";
import {
  beforeAll,
  afterAll,
  beforeEach,
  describe,
  it,
  expect,
  jest,
} from "@jest/globals";
import { setupTests, mockRequest, expectStatusCode } from "../helpers";
import {
  createTestData,
  cleanupTestData,
  createCityWithoutProject,
  TestData,
} from "../helpers/testDataCreationHelper";
import { GET } from "@/app/api/v1/city/[city]/modules/[module]/access/route";
import { ModuleAccessService } from "@/backend/ModuleAccessService";
import { randomUUID } from "crypto";
import { AppSession, Auth } from "@/lib/auth";
import { Roles } from "@/util/types";

describe("City Module Access Route", () => {
  const testModuleId = "077690c6-6fa3-44e1-84b7-6d758a6a4d88";
  let testData: TestData;
  let mockHasModuleAccess: jest.SpiedFunction<
    typeof ModuleAccessService.hasModuleAccess
  >;
  let mockAdminSession: AppSession;
  let mockUserSession: AppSession;

  beforeAll(async () => {
    setupTests();
    await db.initialize();

    testData = await createTestData();

    // Create test sessions
    mockAdminSession = {
      user: { id: testData.userId, role: Roles.Admin },
      expires: "1h",
    };

    mockUserSession = {
      user: { id: testData.userId, role: Roles.User },
      expires: "1h",
    };
  });

  afterAll(async () => {
    await cleanupTestData(testData);

    if (db.sequelize) await db.sequelize.close();
  });

  beforeEach(() => {
    mockHasModuleAccess = jest.spyOn(ModuleAccessService, "hasModuleAccess");
    mockHasModuleAccess.mockClear();
  });

  function getModuleAccess(
    session: AppSession | null,
    params: { city: string; module: string } = {
      city: testData.cityId,
      module: testModuleId,
    },
  ) {
    jest.spyOn(Auth, "getServerSession").mockResolvedValue(session);
    return GET(mockRequest(), { params: Promise.resolve(params) });
  }

  it("should return module access data when city and module exist and user is admin", async () => {
    mockHasModuleAccess.mockResolvedValue(true);

    const response = await getModuleAccess(mockAdminSession);
    const data = await response.json();
    await expectStatusCode(response, 200);
    expect(data).toEqual({ data: { hasAccess: true } });
    expect(mockHasModuleAccess).toHaveBeenCalledWith(
      testData.projectId,
      testModuleId,
    );
  }, 45_000);

  it("should return module access data when user has access to the city", async () => {
    mockHasModuleAccess.mockResolvedValue(true);

    // Create a city user association
    await db.models.CityUser.create({
      cityUserId: randomUUID(),
      userId: testData.userId,
      cityId: testData.cityId,
    });

    const response = await getModuleAccess(mockUserSession);
    const data = await response.json();
    await expectStatusCode(response, 200);
    expect(data).toEqual({ data: { hasAccess: true } });
    expect(mockHasModuleAccess).toHaveBeenCalledWith(
      testData.projectId,
      testModuleId,
    );

    // Cleanup
    await db.models.CityUser.destroy({
      where: { userId: testData.userId, cityId: testData.cityId },
    });
  }, 45_000);

  it("should return module access data when access is denied", async () => {
    mockHasModuleAccess.mockResolvedValue(false);

    const response = await getModuleAccess(mockAdminSession);
    const data = await response.json();
    await expectStatusCode(response, 200);
    expect(data).toEqual({ data: { hasAccess: false } });
    expect(mockHasModuleAccess).toHaveBeenCalledWith(
      testData.projectId,
      testModuleId,
    );
  }, 45_000);

  it("should return 401 when user has no access to the city", async () => {
    const response = await getModuleAccess(mockUserSession);
    await expectStatusCode(response, 401);
    const data = await response.json();
    expect(data.error.message).toMatch(/User is not part of this city/);
  }, 90_000);

  it("should return 401 when no session is provided", async () => {
    const response = await getModuleAccess(null);
    await expectStatusCode(response, 401);
    const data = await response.json();
    expect(data.error.message).toMatch(/Not signed in/);
  }, 90_000);

  it("should return 404 when city is not found", async () => {
    const response = await getModuleAccess(mockAdminSession, {
      city: randomUUID(),
      module: testModuleId,
    });
    await expectStatusCode(response, 404);
    const data = await response.json();
    expect(data.error.message).toMatch(/City not found/);
  }, 90_000);

  it("should return 500 when city has no project", async () => {
    const cityWithoutProject = await createCityWithoutProject();
    const response = await getModuleAccess(mockAdminSession, {
      city: cityWithoutProject,
      module: testModuleId,
    });
    await expectStatusCode(response, 500);
    const data = await response.json();
    expect(data.error.message).toMatch(/Internal server error/);

    await db.models.City.destroy({
      where: { cityId: cityWithoutProject },
    });
  }, 90_000);

  it("should return 400 when moduleId is missing", async () => {
    const response = await getModuleAccess(mockAdminSession, {
      city: testData.cityId,
      module: "",
    });
    await expectStatusCode(response, 400);
    const data = await response.json();
    expect(data.error.message).toMatch(/Invalid request/);
  }, 90_000);

  it("should return 500 and error message when service throws", async () => {
    mockHasModuleAccess.mockRejectedValue(new Error("Database error"));

    const response = await getModuleAccess(mockAdminSession);
    await expectStatusCode(response, 500);
    const data = await response.json();
    expect(data.error.message).toMatch(/Internal server error/);
  }, 90_000);
});
