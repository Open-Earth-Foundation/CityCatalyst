import createHttpError from "http-errors";
import type { AppSession } from "@/lib/auth";
import { PermissionService } from "@/backend/permissions/PermissionService";
import type { IngestScope } from "./types";

/** Authorize the destination and use the hierarchy loaded by the permission check. */
export async function resolveDocumentTarget(
  session: AppSession,
  requested: IngestScope,
): Promise<IngestScope> {
  const { inventoryId, cityId, projectId, organizationId } = requested;
  let target: IngestScope;
  if (inventoryId || cityId) {
    const { resource } = await PermissionService.checkAccess(
      session,
      inventoryId ? { inventoryId } : { cityId: cityId ?? undefined },
      { allowPublicRead: false },
    );
    const city =
      resource && "inventoryId" in resource ? resource.city : resource;
    if (!city || !("cityId" in city) || !city.project?.organizationId) {
      throw new createHttpError.NotFound("Ingest target city not found");
    }
    target = {
      inventoryId,
      cityId: city.cityId,
      projectId: city.project.projectId,
      organizationId: city.project.organizationId,
    };
  } else if (projectId) {
    const { resource } = await PermissionService.canAccessProject(
      session,
      projectId,
    );
    if (!resource || !("organizationId" in resource)) {
      throw new createHttpError.NotFound("Ingest target project not found");
    }
    target = { projectId, organizationId: resource.organizationId };
  } else if (organizationId) {
    const { resource } = await PermissionService.canAccessOrganization(
      session,
      organizationId,
    );
    if (!resource) {
      throw new createHttpError.NotFound(
        "Ingest target organization not found",
      );
    }
    target = { organizationId };
  } else {
    // An empty target reuses the already authorized document scope.
    return {};
  }

  for (const key of ["cityId", "projectId", "organizationId"] as const) {
    if (
      requested[key] &&
      requested[key].toLowerCase() !== target[key]?.toLowerCase()
    ) {
      throw new createHttpError.BadRequest("Inconsistent ingest target");
    }
  }
  return target;
}
