import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import {
  DELETE as deleteCity,
  GET as findCity,
  PATCH as updateCity,
} from "@/app/api/v1/city/[city]/route";
import { GET as getAllCities } from "@/app/api/v1/admin/all-cities/route";
import { POST as createCity } from "@/app/api/v1/city/route";
import { db } from "@/models";
import { CreateCityRequest } from "@/util/validation";
import assert from "node:assert";
import {
  expectStatusCode,
  mockRequest,
  setupTests,
  testUserID,
} from "../helpers";
import { cases } from "../helpers/cases";
import { City } from "@/models/City";
import { randomUUID } from "node:crypto";
import { AppSession, Auth } from "@/lib/auth";
import { User } from "@/models/User";
import { Roles } from "@/util/types";
import { Project } from "@/models/Project";

const cityData: Omit<CreateCityRequest, "projectId"> = {
  locode: "XX_CITY",
  name: "Test City",
  country: "Test Country",
  region: "Test Region",
  area: 1337,
};

const city2: Omit<CreateCityRequest, "projectId"> = {
  locode: "XX_CITY",
  name: "Test City 2",
  country: "Test Country 2",
  region: "Test Region 2",
  area: 1338,
};

const invalidCity = {
  locode: "",
  name: "",
  country: 4,
  region: 6,
  area: "",
};

// Test users with different permission levels
const collaboratorUserId = randomUUID();
const orgAdminUserId = randomUUID();
const projectAdminUserId = randomUUID();

const collaboratorSession: AppSession = {
  user: { id: collaboratorUserId, role: Roles.User },
  expires: "1h",
};

const orgAdminSession: AppSession = {
  user: { id: orgAdminUserId, role: Roles.User },
  expires: "1h",
};

const projectAdminSession: AppSession = {
  user: { id: projectAdminUserId, role: Roles.User },
  expires: "1h",
};

const systemAdminSession: AppSession = {
  user: { id: testUserID, role: Roles.Admin },
  expires: "1h",
};

const emptyParams = { params: Promise.resolve({}) };

describe("City API", () => {
  let city: City;
  let collaboratorUser: User;
  let project: Project;
  let organizationId: string;

  const prevGetServerSession = Auth.getServerSession;

  beforeAll(async () => {
    setupTests();
    await db.initialize();

    // Create test users
    [collaboratorUser] = await db.models.User.upsert({
      userId: collaboratorUserId,
      name: "COLLABORATOR_USER",
    });
    await db.models.User.upsert({
      userId: orgAdminUserId,
      name: "ORG_ADMIN_USER",
    });
    await db.models.User.upsert({
      userId: projectAdminUserId,
      name: "PROJECT_ADMIN_USER",
    });

    project = (await Project.findOne({
      where: { name: "cc_project_default" },
    })) as Project;

    if (!project) {
      throw new Error("Default project not found. Test setup incomplete.");
    }

    // Get the organization ID from the project
    const projectWithOrg = await db.models.Project.findByPk(project.projectId, {
      include: [
        {
          model: db.models.Organization,
          as: "organization",
          attributes: ["organizationId"],
        },
      ],
    });
    organizationId = projectWithOrg?.organization?.organizationId as string;

    if (!organizationId) {
      throw new Error("Could not find organization for default project");
    }

    // Make orgAdminUser an organization admin
    await db.models.OrganizationAdmin.create({
      organizationAdminId: randomUUID(),
      userId: orgAdminUserId,
      organizationId: organizationId,
    });

    // Make projectAdminUser an admin of the city's project
    await db.models.ProjectAdmin.create({
      projectAdminId: randomUUID(),
      userId: projectAdminUserId,
      projectId: project.projectId,
    });
  });

  const recreateCity = async () => {
    // Clean up any existing test city from previous test runs
    if (city) {
      try {
        // Clear any users that have this city as their default before deleting
        await db.models.User.update(
          { defaultCityId: null },
          { where: { defaultCityId: city.cityId } },
        );
        await city.destroy();
      } catch {
        // Ignore errors if city was already deleted
      }
    }

    city = await db.models.City.create({
      ...cityData,
      cityId: randomUUID(),
      projectId: project.projectId,
    });
    await city.addUser(collaboratorUser);
  };

  beforeEach(recreateCity);

  afterAll(async () => {
    Auth.getServerSession = prevGetServerSession;
    await db.models.ProjectAdmin.destroy({
      where: { userId: projectAdminUserId },
    });
    if (db.sequelize) await db.sequelize.close();
  });

  it(
    "should create a city only as org admin with valid data",
    () =>
      cases(
        {
          "should create a city as org admin": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(orgAdminSession),
            );

            const req = mockRequest({
              ...cityData,
              projectId: project?.projectId,
            });
            const res = await createCity(req, emptyParams);
            await expectStatusCode(res, 200);
            const { data } = await res.json();
            assert.equal(data.locode, cityData.locode);
            assert.equal(data.name, cityData.name);
            assert.equal(data.country, cityData.country);
            assert.equal(data.region, cityData.region);
            assert.equal(data.area, cityData.area);
          },

          "should reject city creation as collaborator": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(collaboratorSession),
            );

            const req = mockRequest({
              ...cityData,
              projectId: project?.projectId,
            });
            const res = await createCity(req, emptyParams);
            await expectStatusCode(res, 403);
            const { error } = await res.json();
            assert.equal(
              error.message,
              "You do not have access to this project",
            );
          },

          "should not create a city with invalid data as org admin":
            async () => {
              Auth.getServerSession = jest.fn(() =>
                Promise.resolve(orgAdminSession),
              );

              const req = mockRequest(invalidCity);
              const res = await createCity(req, emptyParams);
              await expectStatusCode(res, 400);
              const {
                error: { issues },
              } = await res.json();
              assert.equal(issues.length, 5);
            },
        },
        { reset: recreateCity },
      ),
    60000,
  );

  it(
    "should find an existing city and return 404 for a missing one",
    () =>
      cases(
        {
          "should find a city as collaborator": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(collaboratorSession),
            );

            const req = mockRequest();
            const res = await findCity(req, {
              params: Promise.resolve({ city: city.cityId }),
            });
            await expectStatusCode(res, 200);
            const { data } = await res.json();
            assert.equal(data.locode, cityData.locode);
            assert.equal(data.name, cityData.name);
            assert.equal(data.country, cityData.country);
            assert.equal(data.region, cityData.region);
            assert.equal(data.area, cityData.area);
          },

          "should not find a non-existing city as org admin": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(orgAdminSession),
            );

            const req = mockRequest();
            const res = await findCity(req, {
              params: Promise.resolve({ city: randomUUID() }),
            });
            await expectStatusCode(res, 404);
          },
        },
        { reset: recreateCity },
      ),
    60000,
  );

  it(
    "should list all cities only for system admins",
    () =>
      cases(
        {
          "should prevent unauthorized access to all city data as collaborator":
            async () => {
              Auth.getServerSession = jest.fn(() =>
                Promise.resolve(collaboratorSession),
              );
              const req = mockRequest();
              const res = await getAllCities(req, emptyParams);
              await expectStatusCode(res, 403);
            },

          "should get all cities for system admin": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(systemAdminSession),
            );
            const req = mockRequest();
            const res = await getAllCities(req, emptyParams);
            await expectStatusCode(res, 200);
            const { data } = await res.json();
            assert.notEqual(data.length, 0);
          },
        },
        { reset: recreateCity },
      ),
    60000,
  );

  it(
    "should update a city only with valid values",
    () =>
      cases(
        {
          "should update a city": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(collaboratorSession),
            );

            const req = mockRequest({ ...city2, projectId: project.projectId });
            const res = await updateCity(req, {
              params: Promise.resolve({ city: city.cityId }),
            });
            await expectStatusCode(res, 200);
            const { data } = await res.json();
            assert.equal(data.locode, city2.locode);
            assert.equal(data.name, city2.name);
            assert.equal(data.country, city2.country);
            assert.equal(data.region, city2.region);
            assert.equal(data.area, city2.area);
          },

          // No session is set here: this case runs as the collaborator that
          // the previous case signed in.
          "should not update a city with invalid values": async () => {
            const req = mockRequest(invalidCity);
            const res = await updateCity(req, {
              params: Promise.resolve({ city: city.cityId }),
            });
            await expectStatusCode(res, 400);
            const {
              error: { issues },
            } = await res.json();
            assert.equal(issues.length, 5);
          },
        },
        { reset: recreateCity },
      ),
    60000,
  );

  it(
    "should reject city deletion as collaborator and as project admin",
    () =>
      cases(
        {
          "should reject city deletion as collaborator": async () => {
            // The collaborator really is a member of this city, so the denial comes
            // from the role check and not from missing membership.
            const membership = await db.models.CityUser.findOne({
              where: { cityId: city.cityId, userId: collaboratorUserId },
            });
            expect(membership).not.toBeNull();

            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(collaboratorSession),
            );
            const req = mockRequest();
            const res = await deleteCity(req, {
              params: Promise.resolve({ city: city.cityId }),
            });
            await expectStatusCode(res, 403);
            const { error } = await res.json();
            assert.equal(
              error.message,
              "You do not have permission to delete this city",
            );

            expect(await City.findByPk(city.cityId)).not.toBeNull();
          },

          "should reject city deletion as project admin": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(projectAdminSession),
            );
            const req = mockRequest();
            const res = await deleteCity(req, {
              params: Promise.resolve({ city: city.cityId }),
            });
            await expectStatusCode(res, 403);
            const { error } = await res.json();
            assert.equal(
              error.message,
              "You do not have permission to delete this city",
            );

            expect(await City.findByPk(city.cityId)).not.toBeNull();
          },
        },
        { reset: recreateCity },
      ),
    60000,
  );

  it(
    "should delete an existing city as org admin or system admin and return 404 for a missing one",
    () =>
      cases(
        {
          "should delete a city as org admin": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(orgAdminSession),
            );
            const req = mockRequest();
            const res = await deleteCity(req, {
              params: Promise.resolve({ city: city.cityId }),
            });
            await expectStatusCode(res, 200);
            const { data, deleted } = await res.json();
            assert.equal(deleted, true);
            assert.equal(data.locode, cityData.locode);
            assert.equal(data.name, cityData.name);
            assert.equal(data.country, cityData.country);
            assert.equal(data.region, cityData.region);
            assert.equal(data.area, cityData.area);

            expect(await City.findByPk(city.cityId)).toBeNull();
          },

          "should delete a city as system admin": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(systemAdminSession),
            );
            const req = mockRequest();
            const res = await deleteCity(req, {
              params: Promise.resolve({ city: city.cityId }),
            });
            await expectStatusCode(res, 200);
            const { deleted } = await res.json();
            assert.equal(deleted, true);

            expect(await City.findByPk(city.cityId)).toBeNull();
          },

          "should not delete a non-existing city as org admin": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(orgAdminSession),
            );
            const req = mockRequest();
            const res = await deleteCity(req, {
              params: Promise.resolve({ city: randomUUID() }),
            });
            await expectStatusCode(res, 404);
          },

          "should not delete a non-existing city as system admin": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(systemAdminSession),
            );
            const req = mockRequest();
            const res = await deleteCity(req, {
              params: Promise.resolve({ city: randomUUID() }),
            });
            await expectStatusCode(res, 404);
          },
        },
        { reset: recreateCity },
      ),
    90000,
  );
});
