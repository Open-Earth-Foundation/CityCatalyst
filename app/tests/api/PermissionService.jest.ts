import { beforeAll, afterAll, describe, expect, it } from "@jest/globals";
import { db } from "@/models";
import { PermissionService } from "@/backend/permissions/PermissionService";
import { UserRole } from "@/util/types";
import { Roles } from "@/util/types";
import {
  createTestData,
  cleanupTestData,
  TestData,
} from "../helpers/testDataCreationHelper";
import { setupTests } from "../helpers";
import { randomUUID } from "crypto";
import { City } from "@/models/City";

describe("PermissionService", () => {
  let testData: TestData;
  let collaboratorUserId: string;
  let projectAdminUserId: string;
  let orgAdminUserId: string;
  let systemAdminUserId: string;
  let otherOrgAdminUserId: string;
  let otherTestData: TestData;

  // Mock session objects
  const createSession = (userId: string, role: Roles = Roles.User) => ({
    user: { id: userId, role },
    expires: "1h",
  });

  beforeAll(async () => {
    setupTests();
    await db.initialize();

    // Create main test data hierarchy
    testData = await createTestData({
      organizationName: "Test Organization",
      projectName: "Test Project",
      cityName: "Test City",
    });

    // Create another organization for cross-org access tests
    otherTestData = await createTestData({
      organizationName: "Other Organization",
      projectName: "Other Project",
      cityName: "Other City",
    });

    // Create test users with different permission levels
    collaboratorUserId = randomUUID();
    projectAdminUserId = randomUUID();
    orgAdminUserId = randomUUID();
    systemAdminUserId = randomUUID();
    otherOrgAdminUserId = randomUUID();

    // Create users in database
    await db.models.User.bulkCreate([
      { userId: collaboratorUserId, name: "Collaborator User" },
      { userId: projectAdminUserId, name: "Project Admin User" },
      { userId: orgAdminUserId, name: "Org Admin User" },
      { userId: systemAdminUserId, name: "System Admin User" },
      { userId: otherOrgAdminUserId, name: "Other Org Admin User" },
    ]);

    // Set up permissions
    // 1. Collaborator - city access only
    const city = await db.models.City.findByPk(testData.cityId);
    await city!.addUser(collaboratorUserId);

    // 2. Project Admin
    await db.models.ProjectAdmin.create({
      projectAdminId: randomUUID(),
      userId: projectAdminUserId,
      projectId: testData.projectId,
    });

    // 3. Organization Admin
    await db.models.OrganizationAdmin.create({
      organizationAdminId: randomUUID(),
      userId: orgAdminUserId,
      organizationId: testData.organizationId,
    });

    // 4. Admin in different organization
    await db.models.OrganizationAdmin.create({
      organizationAdminId: randomUUID(),
      userId: otherOrgAdminUserId,
      organizationId: otherTestData.organizationId,
    });
  });

  afterAll(async () => {
    await cleanupTestData(testData);
    await cleanupTestData(otherTestData);
    if (db.sequelize) await db.sequelize.close();
  });

  describe("checkAccess", () => {
    it("should allow system admin to access any resource", async () => {
      const session = createSession(systemAdminUserId, Roles.Admin);

      // Create a real inventory for the test
      const inventoryId = randomUUID();
      await db.models.Inventory.create({
        inventoryId,
        cityId: testData.cityId,
        inventoryName: "Test Inventory",
        year: 2023,
        totalEmissions: 1000,
      });

      const result = await PermissionService.checkAccess(session, {
        inventoryId,
      });

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.ORG_ADMIN);
    });

    it("should throw unauthorized for null session", async () => {
      await expect(
        PermissionService.checkAccess(null, { cityId: testData.cityId }),
      ).rejects.toThrow("Authentication required");
    });

    // Checks that run against testData's city or project.
    type Session = ReturnType<typeof createSession>;
    const allowedChecks = {
      checkAccess: (session: Session) =>
        PermissionService.checkAccess(session, { cityId: testData.cityId }),
      canAccessCity: (session: Session) =>
        PermissionService.canAccessCity(session, testData.cityId),
      canCreateInventory: (session: Session) =>
        PermissionService.canCreateInventory(session, testData.cityId),
      canDeleteCity: (session: Session) =>
        PermissionService.canDeleteCity(session, testData.cityId),
      canAccessProject: (session: Session) =>
        PermissionService.canAccessProject(session, testData.projectId),
      canCreateCity: (session: Session) =>
        PermissionService.canCreateCity(session, testData.projectId),
    };

    it.each([
      ["org admin", "checkAccess", UserRole.ORG_ADMIN],
      ["project admin", "checkAccess", UserRole.PROJECT_ADMIN],
      ["collaborator", "checkAccess", UserRole.COLLABORATOR],
      ["org admin", "canAccessCity", UserRole.ORG_ADMIN],
      ["org admin", "canCreateInventory", UserRole.ORG_ADMIN],
      ["org admin", "canDeleteCity", UserRole.ORG_ADMIN],
      ["org admin", "canAccessProject", UserRole.ORG_ADMIN],
      ["org admin", "canCreateCity", UserRole.ORG_ADMIN],
    ] as const)("allows %s through %s as %s", async (user, check, role) => {
      const userIds = {
        "org admin": orgAdminUserId,
        "project admin": projectAdminUserId,
        collaborator: collaboratorUserId,
      };

      const result = await allowedChecks[check](createSession(userIds[user]));

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(role);
      // The organization is resolved from the city or project in the context.
      expect(result.organizationId).toBe(testData.organizationId);
    });

    it("should deny access to user with no permissions", async () => {
      const session = createSession(randomUUID()); // User not in any org

      await expect(
        PermissionService.checkAccess(session, { cityId: testData.cityId }),
      ).rejects.toThrow("You do not have access to this resource");
    });

    it("should deny cross-organization access", async () => {
      const session = createSession(orgAdminUserId); // Admin of testData org

      // Try to access city from other organization
      await expect(
        PermissionService.checkAccess(session, {
          cityId: otherTestData.cityId,
        }),
      ).rejects.toThrow("You do not have access to this resource");
    });
  });

  describe("canAccessOrganization", () => {
    it("should allow org admin to access organization", async () => {
      const session = createSession(orgAdminUserId);

      const result = await PermissionService.canAccessOrganization(
        session,
        testData.organizationId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.ORG_ADMIN);
    });

    it("should deny project admin access to organization", async () => {
      const session = createSession(projectAdminUserId);

      await expect(
        PermissionService.canAccessOrganization(
          session,
          testData.organizationId,
        ),
      ).rejects.toThrow("You do not have access to this organization");
    });

    it("should deny collaborator access to organization", async () => {
      const session = createSession(collaboratorUserId);

      await expect(
        PermissionService.canAccessOrganization(
          session,
          testData.organizationId,
        ),
      ).rejects.toThrow("You do not have access to this organization");
    });
  });

  describe("canAccessProject", () => {
    it("should allow project admin to access their project", async () => {
      const session = createSession(projectAdminUserId);

      const result = await PermissionService.canAccessProject(
        session,
        testData.projectId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.PROJECT_ADMIN);
    });

    it("should deny collaborator access to project", async () => {
      const session = createSession(collaboratorUserId);

      await expect(
        PermissionService.canAccessProject(session, testData.projectId),
      ).rejects.toThrow("You do not have access to this project");
    });
  });

  describe("canCreateCity", () => {
    it("should allow project admin to create city", async () => {
      const session = createSession(projectAdminUserId);

      const result = await PermissionService.canCreateCity(
        session,
        testData.projectId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.PROJECT_ADMIN);
    });
  });

  describe("canCreateInventory", () => {
    it("should allow project admin to create inventory", async () => {
      const session = createSession(projectAdminUserId);

      const result = await PermissionService.canCreateInventory(
        session,
        testData.cityId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.PROJECT_ADMIN);
    });
  });

  describe("canAccessCity", () => {
    it("should allow project admin to access city", async () => {
      const session = createSession(projectAdminUserId);

      const result = await PermissionService.canAccessCity(
        session,
        testData.cityId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.PROJECT_ADMIN);
    });

    it("should allow collaborator to access their assigned city", async () => {
      const session = createSession(collaboratorUserId);

      const result = await PermissionService.canAccessCity(
        session,
        testData.cityId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.COLLABORATOR);
    });
  });

  describe("canDeleteCity", () => {
    it("should deny project admin ability to delete city", async () => {
      const session = createSession(projectAdminUserId);

      await expect(
        PermissionService.canDeleteCity(session, testData.cityId),
      ).rejects.toThrow("You do not have permission to delete this city");
    });

    it("should deny collaborator ability to delete city", async () => {
      const session = createSession(collaboratorUserId);

      await expect(
        PermissionService.canDeleteCity(session, testData.cityId),
      ).rejects.toThrow("You do not have permission to delete this city");
    });
  });

  describe("canAccessInventory", () => {
    let inventoryId: string;

    beforeAll(async () => {
      // Create a test inventory
      const inventory = await db.models.Inventory.create({
        inventoryId: randomUUID(),
        inventoryName: "Test Inventory",
        year: 2023,
        cityId: testData.cityId,
      });
      inventoryId = inventory.inventoryId;
    });

    it("should allow project admin to access inventory", async () => {
      const session = createSession(projectAdminUserId);

      const result = await PermissionService.canAccessInventory(
        session,
        inventoryId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.PROJECT_ADMIN);
    });

    it("should allow collaborator to access inventory in their city", async () => {
      const session = createSession(collaboratorUserId);

      const result = await PermissionService.canAccessInventory(
        session,
        inventoryId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.COLLABORATOR);
    });

    it("requires membership when a caller disables public reads", async () => {
      const inventory = await db.models.Inventory.create({
        inventoryId: randomUUID(),
        inventoryName: "Public test inventory",
        year: 2024,
        cityId: testData.cityId,
        isPublic: true,
      });
      const outsider = createSession(otherOrgAdminUserId);

      await expect(
        PermissionService.canAccessInventory(null, inventory.inventoryId),
      ).resolves.toMatchObject({ userRole: UserRole.PUBLIC_READER });
      await expect(
        PermissionService.canAccessInventory(outsider, inventory.inventoryId),
      ).resolves.toMatchObject({ userRole: UserRole.PUBLIC_READER });
      await expect(
        PermissionService.canAccessInventory(outsider, inventory.inventoryId, {
          allowPublicRead: false,
        }),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        PermissionService.canAccessInventory(
          createSession(collaboratorUserId),
          inventory.inventoryId,
          { allowPublicRead: false },
        ),
      ).resolves.toMatchObject({ userRole: UserRole.COLLABORATOR });
      await expect(
        PermissionService.canAccessInventory(
          createSession(orgAdminUserId),
          inventory.inventoryId,
          { allowPublicRead: false },
        ),
      ).resolves.toMatchObject({ userRole: UserRole.ORG_ADMIN });
    });
  });

  describe("canDeleteInventory", () => {
    let inventoryId: string;

    beforeAll(async () => {
      // Create a test inventory for deletion tests
      const inventory = await db.models.Inventory.create({
        inventoryId: randomUUID(),
        inventoryName: "Test Delete Inventory",
        year: 2023,
        cityId: testData.cityId,
      });
      inventoryId = inventory.inventoryId;
    });

    it("should deny project admin ability to delete inventory", async () => {
      const session = createSession(projectAdminUserId);

      await expect(
        PermissionService.canDeleteInventory(session, inventoryId),
      ).rejects.toThrow("You do not have permission to delete this inventory");
    });
  });

  describe("edge cases", () => {
    it("should handle inactive organization gracefully", async () => {
      // Create inactive organization
      const inactiveOrg = await db.models.Organization.create({
        organizationId: randomUUID(),
        name: "Inactive Org",
        contactEmail: "inactive@test.com",
        active: false,
      });

      const session = createSession(orgAdminUserId);

      await expect(
        PermissionService.checkAccess(
          session,
          {
            organizationId: inactiveOrg.organizationId,
          },
          { requireActive: true },
        ),
      ).rejects.toThrow("Organization is not active");
    });

    it("should properly resolve organization context from project", async () => {
      const session = createSession(orgAdminUserId);

      const result = await PermissionService.checkAccess(session, {
        projectId: testData.projectId,
      });

      expect(result.organizationId).toBe(testData.organizationId);
    });
  });

  describe("resource loading", () => {
    it("should load resource when includeResource is true", async () => {
      const session = createSession(orgAdminUserId);

      const result = await PermissionService.checkAccess(
        session,
        {
          cityId: testData.cityId,
        },
        { includeResource: true },
      );

      expect(result.resource).toBeDefined();
      expect((result.resource as City).cityId).toBe(testData.cityId);
    });

    it("should not load resource when excludeResource is true", async () => {
      const session = createSession(orgAdminUserId);

      const result = await PermissionService.checkAccess(
        session,
        {
          cityId: testData.cityId,
        },
        { excludeResource: true },
      );

      expect(result.resource).toBeUndefined();
    });
  });
});
