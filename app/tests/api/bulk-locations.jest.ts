import { afterAll, beforeAll, describe, expect, it, jest } from "@jest/globals";
import { randomUUID } from "node:crypto";
import { GET as getBulkLocations } from "@/app/api/v1/bulk-locations/route";
import CityBoundaryService from "@/backend/CityBoundaryService";
import { Auth } from "@/lib/auth";
import { db } from "@/models";
import { Roles } from "@/util/types";
import { mockRequest, setupTests } from "../helpers";
import {
  cleanupTestData,
  createTestData,
  TestData,
} from "../helpers/testDataCreationHelper";

describe("GET /api/v1/bulk-locations", () => {
  let ownData: TestData;
  let otherData: TestData;
  const userId = randomUUID();
  const ownLocode = "XX BLA";
  const otherLocode = "XX BLB";
  const prevGetServerSession = Auth.getServerSession;

  const get = (searchParams: Record<string, string>) =>
    getBulkLocations(mockRequest(), {
      params: Promise.resolve({}),
      searchParams,
    });

  beforeAll(async () => {
    setupTests();
    await db.initialize();
    ownData = await createTestData({ organizationName: "Bulk Own Org" });
    otherData = await createTestData({ organizationName: "Bulk Other Org" });
    await db.models.City.update(
      { locode: ownLocode },
      { where: { cityId: ownData.cityId } },
    );
    await db.models.City.update(
      { locode: otherLocode },
      { where: { cityId: otherData.cityId } },
    );
    await db.models.User.create({ userId, name: "Bulk Collaborator" });
    await db.models.CityUser.create({
      cityUserId: randomUUID(),
      userId,
      cityId: ownData.cityId,
    });
    jest.spyOn(CityBoundaryService, "getCityBoundary").mockResolvedValue({
      data: null,
      boundingBox: [0, 0, 2, 2],
      area: 1,
    });
    Auth.getServerSession = jest.fn(() =>
      Promise.resolve({
        user: { id: userId, role: Roles.User },
        expires: "1h",
      }),
    );
  });

  afterAll(async () => {
    Auth.getServerSession = prevGetServerSession;
    jest.restoreAllMocks();
    await db.models.User.destroy({ where: { userId } });
    await cleanupTestData(ownData);
    await cleanupTestData(otherData);
    if (db.sequelize) await db.sequelize.close();
  });

  it("lists only the cities of the requested organization", async () => {
    const res = await get({ organizationId: ownData.organizationId });
    expect(res.status).toBe(200);
    const { data } = await res.json();
    expect(data.map((city: { locode: string }) => city.locode)).toEqual([
      ownLocode,
    ]);
  });

  it("rejects an organizationId used to reach another organization's project", async () => {
    const res = await get({
      organizationId: ownData.organizationId,
      projectId: otherData.projectId,
    });
    expect(res.status).toBe(403);
  });

  it("rejects a collaborator whose only city is in another organization", async () => {
    const res = await get({ organizationId: otherData.organizationId });
    expect(res.status).toBe(403);
  });
});
