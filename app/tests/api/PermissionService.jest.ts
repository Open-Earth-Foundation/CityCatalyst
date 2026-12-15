import { beforeAll, afterAll, describe, expect, it, jest } from "@jest/globals";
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

    it("should throw resource not found for non-existent resource", async () => {
      const session = createSession(orgAdminUserId);

      await expect(
        PermissionService.checkAccess(session, { inventoryId: randomUUID() }),
      ).rejects.toThrow("The requested resource was not found");
    });

    it("should return correct access for org admin", async () => {
      const session = createSession(orgAdminUserId);

      const result = await PermissionService.checkAccess(session, {
        cityId: testData.cityId,
      });

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.ORG_ADMIN);
      expect(result.organizationId).toBe(testData.organizationId);
    });

    it("should return correct access for project admin", async () => {
      const session = createSession(projectAdminUserId);

      const result = await PermissionService.checkAccess(session, {
        cityId: testData.cityId,
      });

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.PROJECT_ADMIN);
      expect(result.organizationId).toBe(testData.organizationId);
    });

    it("should return correct access for collaborator", async () => {
      const session = createSession(collaboratorUserId);

      const result = await PermissionService.checkAccess(session, {
        cityId: testData.cityId,
      });

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.COLLABORATOR);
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
    it("should allow org admin to access project", async () => {
      const session = createSession(orgAdminUserId);

      const result = await PermissionService.canAccessProject(
        session,
        testData.projectId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.ORG_ADMIN);
    });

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
    it("should allow org admin to create city", async () => {
      const session = createSession(orgAdminUserId);

      const result = await PermissionService.canCreateCity(
        session,
        testData.projectId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.ORG_ADMIN);
    });

    it("should allow project admin to create city", async () => {
      const session = createSession(projectAdminUserId);

      const result = await PermissionService.canCreateCity(
        session,
        testData.projectId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.PROJECT_ADMIN);
    });

    it("should deny collaborator ability to create city", async () => {
      const session = createSession(collaboratorUserId);

      await expect(
        PermissionService.canCreateCity(session, testData.projectId),
      ).rejects.toThrow("You do not have access to this project");
    });
  });

  describe("canCreateInventory", () => {
    it("should allow org admin to create inventory", async () => {
      const session = createSession(orgAdminUserId);

      const result = await PermissionService.canCreateInventory(
        session,
        testData.cityId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.ORG_ADMIN);
    });

    it("should allow project admin to create inventory", async () => {
      const session = createSession(projectAdminUserId);

      const result = await PermissionService.canCreateInventory(
        session,
        testData.cityId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.PROJECT_ADMIN);
    });

    it("should deny collaborator ability to create inventory", async () => {
      const session = createSession(collaboratorUserId);

      await expect(
        PermissionService.canCreateInventory(session, testData.cityId),
      ).rejects.toThrow(
        "You do not have permission to create inventories in this city",
      );
    });
  });

  describe("canAccessCity", () => {
    it("should allow org admin to access city", async () => {
      const session = createSession(orgAdminUserId);

      const result = await PermissionService.canAccessCity(
        session,
        testData.cityId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.ORG_ADMIN);
    });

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
    it("should allow org admin to delete city", async () => {
      const session = createSession(orgAdminUserId);

      const result = await PermissionService.canDeleteCity(
        session,
        testData.cityId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.ORG_ADMIN);
    });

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

    it("should allow org admin to access inventory", async () => {
      const session = createSession(orgAdminUserId);

      const result = await PermissionService.canAccessInventory(
        session,
        inventoryId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.ORG_ADMIN);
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

    it("should deny a collaborator access to a private inventory of another organization", async () => {
      const otherInventory = await db.models.Inventory.create({
        inventoryId: randomUUID(),
        inventoryName: "Other Org Private Inventory",
        year: 2023,
        cityId: otherTestData.cityId,
        isPublic: false,
      });
      const session = createSession(collaboratorUserId);

      await expect(
        PermissionService.canAccessInventory(
          session,
          otherInventory.inventoryId,
        ),
      ).rejects.toMatchObject({ status: 403 });
      await expect(
        PermissionService.canEditInventory(session, otherInventory.inventoryId),
      ).rejects.toMatchObject({ status: 403 });
      for (const context of [
        { organizationId: otherTestData.organizationId },
        { projectId: otherTestData.projectId },
      ]) {
        await expect(
          PermissionService.checkAccess(session, context),
        ).rejects.toMatchObject({ status: 403 });
      }
    });
  });

  describe("inventory write permissions", () => {
    let publicInventoryId: string;
    let privateInventoryId: string;

    beforeAll(async () => {
      const publicInventory = await db.models.Inventory.create({
        inventoryId: randomUUID(),
        inventoryName: "Public edit test inventory",
        year: 2024,
        cityId: testData.cityId,
        isPublic: true,
      });
      publicInventoryId = publicInventory.inventoryId;
      const privateInventory = await db.models.Inventory.create({
        inventoryId: randomUUID(),
        inventoryName: "Private edit test inventory",
        year: 2024,
        cityId: testData.cityId,
      });
      privateInventoryId = privateInventory.inventoryId;
    });

    it("rejects a request without a session on a public inventory", async () => {
      await expect(
        PermissionService.canEditInventory(null, publicInventoryId),
      ).rejects.toMatchObject({ status: 401 });
    });

    it("rejects a request without a session on a private inventory", async () => {
      await expect(
        PermissionService.canEditInventory(null, privateInventoryId),
      ).rejects.toMatchObject({ status: 401 });
    });

    it("rejects a signed-in non-member on a public inventory", async () => {
      await expect(
        PermissionService.canEditInventory(
          createSession(otherOrgAdminUserId),
          publicInventoryId,
        ),
      ).rejects.toMatchObject({ status: 403 });
    });

    it("rejects a signed-in non-member on a private inventory", async () => {
      await expect(
        PermissionService.canEditInventory(
          createSession(otherOrgAdminUserId),
          privateInventoryId,
        ),
      ).rejects.toMatchObject({ status: 403 });
    });

    it("gives a collaborator their real role on a public inventory", async () => {
      await expect(
        PermissionService.canEditInventory(
          createSession(collaboratorUserId),
          publicInventoryId,
        ),
      ).resolves.toMatchObject({ userRole: UserRole.COLLABORATOR });
    });

    it("gives a collaborator their real role on a private inventory", async () => {
      await expect(
        PermissionService.canEditInventory(
          createSession(collaboratorUserId),
          privateInventoryId,
        ),
      ).resolves.toMatchObject({ userRole: UserRole.COLLABORATOR });
    });

    it("gives an org admin their real role on a public inventory", async () => {
      await expect(
        PermissionService.canEditInventory(
          createSession(orgAdminUserId),
          publicInventoryId,
        ),
      ).resolves.toMatchObject({ userRole: UserRole.ORG_ADMIN });
    });

    it("lets a system admin edit a public inventory", async () => {
      await expect(
        PermissionService.canEditInventory(
          createSession(systemAdminUserId, Roles.Admin),
          publicInventoryId,
        ),
      ).resolves.toMatchObject({ userRole: UserRole.ORG_ADMIN });
    });

    it("lets the owning org admin delete a public inventory", async () => {
      await expect(
        PermissionService.canDeleteInventory(
          createSession(orgAdminUserId),
          publicInventoryId,
        ),
      ).resolves.toMatchObject({ userRole: UserRole.ORG_ADMIN });
      await expect(
        PermissionService.canDeleteInventory(null, publicInventoryId),
      ).rejects.toMatchObject({ status: 401 });
    });

    it("still lets a request without a session read a public inventory", async () => {
      await expect(
        PermissionService.canAccessInventory(null, publicInventoryId),
      ).resolves.toMatchObject({ userRole: UserRole.PUBLIC_READER });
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

    it("should allow org admin to delete inventory", async () => {
      const session = createSession(orgAdminUserId);

      const result = await PermissionService.canDeleteInventory(
        session,
        inventoryId,
      );

      expect(result.hasAccess).toBe(true);
      expect(result.userRole).toBe(UserRole.ORG_ADMIN);
    });

    it("should deny project admin ability to delete inventory", async () => {
      const session = createSession(projectAdminUserId);

      await expect(
        PermissionService.canDeleteInventory(session, inventoryId),
      ).rejects.toThrow("You do not have permission to delete this inventory");
    });

    it("should deny collaborator ability to delete inventory", async () => {
      const session = createSession(collaboratorUserId);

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

    it("should properly resolve organization context from city", async () => {
      const session = createSession(orgAdminUserId);

      const result = await PermissionService.checkAccess(session, {
        cityId: testData.cityId,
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

  // Pins every role outcome so query changes in the resolver and role checker
  // cannot change who gets which role.
  describe("role matrix", () => {
    let privateInventoryId: string;
    let publicInventoryId: string;
    let otherOrgCollaboratorId: string;
    let outsiderId: string;

    beforeAll(async () => {
      otherOrgCollaboratorId = randomUUID();
      outsiderId = randomUUID();
      await db.models.User.bulkCreate([
        { userId: otherOrgCollaboratorId, name: "Other Org Collaborator" },
        { userId: outsiderId, name: "Outsider" },
      ]);
      const otherCity = await db.models.City.findByPk(otherTestData.cityId);
      await otherCity!.addUser(otherOrgCollaboratorId);

      privateInventoryId = randomUUID();
      publicInventoryId = randomUUID();
      await db.models.Inventory.bulkCreate([
        {
          inventoryId: privateInventoryId,
          inventoryName: "Matrix private",
          year: 2022,
          cityId: testData.cityId,
        },
        {
          inventoryId: publicInventoryId,
          inventoryName: "Matrix public",
          year: 2021,
          cityId: testData.cityId,
          isPublic: true,
        },
      ]);
    });

    const roleOf = async (
      userId: string | null,
      context: Parameters<typeof PermissionService.checkAccess>[1],
      role: Roles = Roles.User,
    ) => {
      const session = userId ? createSession(userId, role) : null;
      try {
        const access = await PermissionService.checkAccess(session, context, {
          excludeResource: true,
        });
        return { role: access.userRole, organizationId: access.organizationId };
      } catch (error) {
        return { status: (error as { status?: number }).status };
      }
    };

    it("private inventory", async () => {
      const context = { inventoryId: privateInventoryId };
      const org = testData.organizationId;
      expect(await roleOf(systemAdminUserId, context, Roles.Admin)).toEqual({
        role: UserRole.ORG_ADMIN,
        organizationId: org,
      });
      expect(await roleOf(orgAdminUserId, context)).toEqual({
        role: UserRole.ORG_ADMIN,
        organizationId: org,
      });
      expect(await roleOf(projectAdminUserId, context)).toEqual({
        role: UserRole.PROJECT_ADMIN,
        organizationId: org,
      });
      expect(await roleOf(collaboratorUserId, context)).toEqual({
        role: UserRole.COLLABORATOR,
        organizationId: org,
      });
      expect(await roleOf(outsiderId, context)).toEqual({ status: 403 });
      expect(await roleOf(otherOrgAdminUserId, context)).toEqual({
        status: 403,
      });
      expect(await roleOf(null, context)).toEqual({ status: 401 });
    });

    // Without a city in the context, the collaborator role needs a city in the
    // same organization. Membership of another organization's city gives none.
    it("denies a collaborator of another organization's city", async () => {
      for (const context of [
        { inventoryId: privateInventoryId },
        { projectId: testData.projectId },
        { organizationId: testData.organizationId },
      ]) {
        expect(await roleOf(otherOrgCollaboratorId, context)).toEqual({
          status: 403,
        });
      }
    });

    it("public inventory", async () => {
      const context = { inventoryId: publicInventoryId };
      const publicReader = {
        role: UserRole.PUBLIC_READER,
        organizationId: testData.organizationId,
      };
      expect(await roleOf(null, context)).toEqual(publicReader);
      expect(await roleOf(outsiderId, context)).toEqual(publicReader);
      // The public check runs before the role lookup for signed-in users.
      expect(await roleOf(orgAdminUserId, context)).toEqual(publicReader);
      expect(await roleOf(systemAdminUserId, context, Roles.Admin)).toEqual({
        role: UserRole.ORG_ADMIN,
        organizationId: testData.organizationId,
      });
    });

    it("missing inventory", async () => {
      const context = { inventoryId: randomUUID() };
      expect(await roleOf(null, context)).toEqual({ status: 401 });
      expect(await roleOf(collaboratorUserId, context)).toEqual({
        status: 404,
      });
      expect(await roleOf(systemAdminUserId, context, Roles.Admin)).toEqual({
        role: UserRole.ORG_ADMIN,
        organizationId: "system",
      });
      await expect(
        PermissionService.canAccessInventory(
          createSession(systemAdminUserId, Roles.Admin),
          context.inventoryId,
        ),
      ).rejects.toMatchObject({ status: 404 });
    });

    it("city, project and mixed contexts", async () => {
      const org = testData.organizationId;
      const city = { cityId: testData.cityId };
      expect(await roleOf(collaboratorUserId, city)).toEqual({
        role: UserRole.COLLABORATOR,
        organizationId: org,
      });
      expect(await roleOf(otherOrgCollaboratorId, city)).toEqual({
        status: 403,
      });
      expect(await roleOf(null, city)).toEqual({ status: 401 });

      const project = { projectId: testData.projectId };
      expect(await roleOf(projectAdminUserId, project)).toEqual({
        role: UserRole.PROJECT_ADMIN,
        organizationId: org,
      });
      expect(await roleOf(collaboratorUserId, project)).toEqual({
        role: UserRole.COLLABORATOR,
        organizationId: org,
      });
      expect(await roleOf(outsiderId, project)).toEqual({ status: 403 });

      const organization = { organizationId: org };
      expect(await roleOf(orgAdminUserId, organization)).toEqual({
        role: UserRole.ORG_ADMIN,
        organizationId: org,
      });
      expect(await roleOf(projectAdminUserId, organization)).toEqual({
        role: UserRole.PROJECT_ADMIN,
        organizationId: org,
      });
      expect(await roleOf(outsiderId, organization)).toEqual({ status: 403 });

      const cityAndProject = {
        cityId: testData.cityId,
        projectId: testData.projectId,
      };
      expect(await roleOf(projectAdminUserId, cityAndProject)).toEqual({
        role: UserRole.PROJECT_ADMIN,
        organizationId: org,
      });
      expect(await roleOf(collaboratorUserId, cityAndProject)).toEqual({
        role: UserRole.COLLABORATOR,
        organizationId: org,
      });
      expect(
        await roleOf(collaboratorUserId, {
          cityId: otherTestData.cityId,
          projectId: testData.projectId,
        }),
      ).toEqual({ status: 403 });
    });

    it("limits access to the assigned city and project within an organization", async () => {
      const projectId = randomUUID();
      const cityId = randomUUID();
      const siblingCityId = randomUUID();
      const siblingInventory = randomUUID();
      const otherInventory = randomUUID();
      const publicInventory = randomUUID();
      await db.models.Project.create({
        projectId,
        organizationId: testData.organizationId,
        name: "Second project",
        description: "Role matrix",
        cityCountLimit: 2,
      });
      try {
        await db.models.City.bulkCreate([
          { cityId, projectId, name: "Other project city" },
          {
            cityId: siblingCityId,
            projectId: testData.projectId,
            name: "Sibling city",
          },
        ]);
        await db.models.Inventory.bulkCreate([
          {
            inventoryId: siblingInventory,
            cityId: siblingCityId,
            inventoryName: "Sibling",
            year: 2022,
          },
          {
            inventoryId: otherInventory,
            cityId,
            inventoryName: "Other",
            year: 2022,
          },
          {
            inventoryId: publicInventory,
            cityId,
            inventoryName: "Public",
            year: 2021,
            isPublic: true,
          },
        ]);

        expect(
          await roleOf(projectAdminUserId, { inventoryId: siblingInventory }),
        ).toMatchObject({
          role: UserRole.PROJECT_ADMIN,
        });
        expect(
          await roleOf(collaboratorUserId, { inventoryId: siblingInventory }),
        ).toEqual({ status: 403 });
        for (const userId of [collaboratorUserId, projectAdminUserId]) {
          for (const scope of [
            { projectId },
            { cityId },
            { inventoryId: otherInventory },
          ]) {
            expect(await roleOf(userId, scope)).toEqual({ status: 403 });
          }
          expect(
            await roleOf(userId, { inventoryId: publicInventory }),
          ).toMatchObject({
            role: UserRole.PUBLIC_READER,
          });
          await expect(
            PermissionService.canAccessInventory(
              createSession(userId),
              publicInventory,
              { allowPublicRead: false },
            ),
          ).rejects.toMatchObject({ status: 403 });
          expect(
            await roleOf(userId, {
              inventoryId: otherInventory,
              cityId: testData.cityId,
              projectId: testData.projectId,
            }),
          ).toEqual({ status: 403 });
        }
        expect(
          await roleOf(orgAdminUserId, { inventoryId: otherInventory }),
        ).toMatchObject({
          role: UserRole.ORG_ADMIN,
        });
      } finally {
        await db.models.Inventory.destroy({
          where: { cityId: [cityId, siblingCityId] },
        });
        await db.models.City.destroy({
          where: { cityId: [cityId, siblingCityId] },
        });
        await db.models.Project.destroy({ where: { projectId } });
      }
    });

    it("keeps the inventory resource and its total", async () => {
      const access = await PermissionService.canAccessInventory(
        createSession(collaboratorUserId),
        privateInventoryId,
      );
      const resource = access.resource as unknown as {
        inventoryId: string;
        totalEmissions: unknown;
        city: { project: { organization: { organizationId: string } } };
      };
      expect(resource.inventoryId).toBe(privateInventoryId);
      expect(resource.city.project.organization.organizationId).toBe(
        testData.organizationId,
      );
      expect(resource).toHaveProperty("totalEmissions");
    });

    it("checks an inventory in few round trips", async () => {
      const querySpy = jest.spyOn(db.sequelize!, "query");
      try {
        await PermissionService.canAccessInventory(
          createSession(collaboratorUserId),
          privateInventoryId,
          { excludeResource: true },
        );
        // inventory facts, then one role query
        expect(querySpy).toHaveBeenCalledTimes(2);

        querySpy.mockClear();
        await PermissionService.canAccessInventory(null, publicInventoryId, {
          excludeResource: true,
        });
        expect(querySpy).toHaveBeenCalledTimes(1);
      } finally {
        querySpy.mockRestore();
      }
    });
  });
});
