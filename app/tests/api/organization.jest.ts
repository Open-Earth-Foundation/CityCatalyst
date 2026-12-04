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
  DELETE as deleteOrganization,
  GET as getOrganization,
  PATCH as updateOrganization,
} from "@/app/api/v1/organizations/[organization]/route";
import { db } from "@/models";
import { CreateOrganizationRequest } from "@/util/validation";
import {
  expectStatusCode,
  mockRequest,
  setupTests,
  testUserID,
} from "../helpers";
import { Organization } from "@/models/Organization";
import { randomUUID } from "node:crypto";
import { AppSession, Auth } from "@/lib/auth";
import { Roles } from "@/util/types";
import { cases } from "../helpers/cases";

const organizationData: CreateOrganizationRequest = {
  name: "Test Organization - Organization API Test",
  contactEmail: "test-org-api-test@organization.com",
};

const organization2: CreateOrganizationRequest = {
  name: "Test Organization 2 - Organization API Test",
  contactEmail: "test2-org-api-test@organization.com",
};

const invalidOrganization = {
  name: "",
  contactEmail: 123,
};

const mockAdminSession: AppSession = {
  user: { id: testUserID, role: Roles.Admin },
  expires: "1h",
};

const mockUserSession: AppSession = {
  user: { id: testUserID, role: Roles.User },
  expires: "1h",
};

describe("Organization API", () => {
  let organization: Organization;
  const prevGetServerSession = Auth.getServerSession;

  beforeAll(async () => {
    setupTests();
    await db.initialize();
    Auth.getServerSession = jest.fn(() => Promise.resolve(mockAdminSession));
  });

  async function recreateOrganization() {
    await db.models.Organization.destroy({
      where: { name: organizationData.name },
    });
    organization = await db.models.Organization.create({
      active: true,
      ...organizationData,
      organizationId: randomUUID(),
    });
  }

  beforeEach(recreateOrganization);

  afterAll(async () => {
    Auth.getServerSession = prevGetServerSession;
    if (db.sequelize) await db.sequelize.close();
  });

  it(
    "should find only an existing organization",
    () =>
      cases(
        {
          "should find an organization": async () => {
            const req = mockRequest();
            const res = await getOrganization(req, {
              params: Promise.resolve({
                organization: organization.organizationId,
              }),
            });
            await expectStatusCode(res, 200);
            const data = await res.json();
            expect(data.name).toEqual(organizationData.name);
            expect(data.contactEmail).toEqual(organizationData.contactEmail);
          },
          "should not find a non-existing organization": async () => {
            const req = mockRequest();
            const res = await getOrganization(req, {
              params: Promise.resolve({ organization: randomUUID() }),
            });
            await expectStatusCode(res, 404);
          },
        },
        { reset: recreateOrganization },
      ),
    60_000,
  );

  it(
    "should update an organization only with valid values",
    () =>
      cases(
        {
          "should update an organization": async () => {
            const req = mockRequest(organization2);
            const res = await updateOrganization(req, {
              params: Promise.resolve({
                organization: organization.organizationId,
              }),
            });
            await expectStatusCode(res, 200);
            const data = await res.json();
            expect(data.name).toEqual(organization2.name);
            expect(data.contactEmail).toEqual(organization2.contactEmail);
          },
          "should not update an organization with invalid values": async () => {
            const req = mockRequest(invalidOrganization);
            const res = await updateOrganization(req, {
              params: Promise.resolve({
                organization: organization.organizationId,
              }),
            });
            await expectStatusCode(res, 400);
            const {
              error: { issues },
            } = await res.json();
            expect(issues).toEqual([
              {
                code: "invalid_type",
                expected: "string",
                received: "number",
                path: ["contactEmail"],
                message: "Expected string, received number",
              },
            ]);
          },
        },
        { reset: recreateOrganization },
      ),
    60_000,
  );

  it(
    "should delete only an existing organization",
    () =>
      cases(
        {
          "should delete an organization": async () => {
            const req = mockRequest();
            const res = await deleteOrganization(req, {
              params: Promise.resolve({
                organization: organization.organizationId,
              }),
            });
            await expectStatusCode(res, 200);
            const { deleted } = await res.json();
            expect(deleted).toBe(true);
          },
          "should not delete a non-existing organization": async () => {
            const req = mockRequest();
            const res = await deleteOrganization(req, {
              params: Promise.resolve({ organization: randomUUID() }),
            });
            await expectStatusCode(res, 404);
          },
        },
        { reset: recreateOrganization },
      ),
    60_000,
  );

  it(
    "should not allow non-admins to change an organization",
    () =>
      cases(
        {
          "should not allow non-admins to update an organization": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(mockUserSession),
            );
            const req = mockRequest(organization2);
            const res = await updateOrganization(req, {
              params: Promise.resolve({
                organization: organization.organizationId,
              }),
            });
            await expectStatusCode(res, 403);
          },
          "should not allow non-admins to delete an organization": async () => {
            Auth.getServerSession = jest.fn(() =>
              Promise.resolve(mockUserSession),
            );
            const req = mockRequest();
            const res = await deleteOrganization(req, {
              params: Promise.resolve({
                organization: organization.organizationId,
              }),
            });
            await expectStatusCode(res, 403);
          },
        },
        { reset: recreateOrganization },
      ),
    60_000,
  );
});
