import { afterAll, beforeAll, describe, expect, it } from "@jest/globals";
import { randomUUID } from "node:crypto";
import { ProjectService } from "@/backend/ProjectsService";
import { db } from "@/models";
import { setupTests, teardownTests } from "./helpers";

describe("ProjectService.fetchUserProjectIds", () => {
  const userId = randomUUID();
  const lonelyUserId = randomUUID();
  const orgA = randomUUID();
  const orgB = randomUUID();
  const projectAdminProject = randomUUID();
  const cityUserProject = randomUUID();
  const orgAdminProjects = [randomUUID(), randomUUID()];
  const unrelatedProject = randomUUID();
  const cityIds = [randomUUID(), randomUUID()];

  beforeAll(async () => {
    setupTests();
    await db.initialize();
    await db.models.User.bulkCreate([
      { userId, name: "TEST_PROJECT_IDS_USER" },
      { userId: lonelyUserId, name: "TEST_PROJECT_IDS_LONELY" },
    ]);
    await db.models.Organization.bulkCreate([
      { organizationId: orgA, name: "Project ids org A", contactEmail: "a@x" },
      { organizationId: orgB, name: "Project ids org B", contactEmail: "b@x" },
    ]);
    const project = (projectId: string, organizationId: string) => ({
      projectId,
      organizationId,
      name: `Project ids ${projectId.slice(0, 8)}`,
      description: "fetchUserProjectIds test project",
      cityCountLimit: 10,
    });
    await db.models.Project.bulkCreate([
      project(projectAdminProject, orgA),
      project(cityUserProject, orgA),
      project(unrelatedProject, orgA),
      ...orgAdminProjects.map((id) => project(id, orgB)),
    ]);
    // Two cities in the same project: counted once.
    await db.models.City.bulkCreate(
      cityIds.map((cityId) => ({
        cityId,
        name: "Project ids city",
        projectId: cityUserProject,
      })),
    );
    await db.models.CityUser.bulkCreate(
      cityIds.map((cityId) => ({ cityUserId: randomUUID(), userId, cityId })),
    );
    await db.models.ProjectAdmin.create({
      projectAdminId: randomUUID(),
      projectId: projectAdminProject,
      userId,
    });
    await db.models.OrganizationAdmin.create({
      organizationAdminId: randomUUID(),
      organizationId: orgB,
      userId,
    });
  });

  afterAll(async () => {
    await db.models.CityUser.destroy({ where: { cityId: cityIds } });
    await db.models.ProjectAdmin.destroy({ where: { userId } });
    await db.models.OrganizationAdmin.destroy({ where: { userId } });
    await db.models.City.destroy({ where: { cityId: cityIds } });
    await db.models.Project.destroy({
      where: { organizationId: [orgA, orgB] },
    });
    await db.models.Organization.destroy({
      where: { organizationId: [orgA, orgB] },
    });
    await db.models.User.destroy({ where: { userId: [userId, lonelyUserId] } });
    if (db.sequelize) await db.sequelize.close();
    teardownTests();
  });

  it("returns the same projects as fetchUserProjects", async () => {
    const ids = await ProjectService.fetchUserProjectIds(userId);
    const projects = await ProjectService.fetchUserProjects(userId);

    expect([...ids].sort()).toEqual(
      projects.map((project) => project.projectId).sort(),
    );
    expect([...ids].sort()).toEqual(
      [projectAdminProject, cityUserProject, ...orgAdminProjects].sort(),
    );
  });

  it("returns nothing for a user without projects", async () => {
    expect(await ProjectService.fetchUserProjectIds(lonelyUserId)).toEqual([]);
  });
});
