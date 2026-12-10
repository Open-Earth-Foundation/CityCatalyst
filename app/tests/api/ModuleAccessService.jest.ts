import { db } from "@/models";
import {
  beforeAll,
  afterAll,
  beforeEach,
  describe,
  it,
  expect,
} from "@jest/globals";
import { setupTests } from "../helpers";
import {
  createTestData,
  cleanupTestData,
  createTestModule,
  associateProjectWithModule,
  TestData,
} from "../helpers/testDataCreationHelper";
import { ModuleAccessService } from "@/backend/ModuleAccessService";
import { randomUUID } from "crypto";

describe("ModuleAccessService", () => {
  let testData: TestData;
  let testModuleId: string;

  beforeAll(async () => {
    setupTests();
    await db.initialize();
    testData = await createTestData();
    testModuleId = await createTestModule();
  });

  afterAll(async () => {
    // Clean up test data
    await db.models.ProjectModules.destroy({
      where: { projectId: testData.projectId },
    });
    await db.models.Module.destroy({ where: { id: testModuleId } });
    await cleanupTestData(testData);
    if (db.sequelize) await db.sequelize.close();
  });

  beforeEach(async () => {
    // Clean up any project-module associations before each test
    await db.models.ProjectModules.destroy({
      where: { projectId: testData.projectId },
    });
  });

  describe("hasModuleAccess", () => {
    const hasAccess = (
      projectId = testData.projectId,
      moduleId = testModuleId,
    ) => ModuleAccessService.hasModuleAccess(projectId, moduleId);

    async function grantExpiringInDays(days: number) {
      const expiresOn = new Date();
      expiresOn.setDate(expiresOn.getDate() + days);
      await db.models.ProjectModules.create({
        projectId: testData.projectId,
        moduleId: testModuleId,
        expiresOn,
      });
    }

    it("denies access when the module is granted to a different project", async () => {
      await associateProjectWithModule(testData.projectId, testModuleId);
      expect(await hasAccess(randomUUID())).toBe(false);
    });

    it("denies access when the project has a grant for a different module", async () => {
      await associateProjectWithModule(testData.projectId, testModuleId);
      expect(await hasAccess(undefined, randomUUID())).toBe(false);
    });

    it("should return false when project has no access to module", async () => {
      expect(await hasAccess()).toBe(false);
    });

    it("should return false when module access has expired", async () => {
      await grantExpiringInDays(-1); // Yesterday
      expect(await hasAccess()).toBe(false);
    });

    it("should return true when module access has not expired", async () => {
      await grantExpiringInDays(1); // Tomorrow
      expect(await hasAccess()).toBe(true);
    });

    it("should return true when module access has no expiration date", async () => {
      await associateProjectWithModule(testData.projectId, testModuleId);
      expect(await hasAccess()).toBe(true);
    });
  });
});
