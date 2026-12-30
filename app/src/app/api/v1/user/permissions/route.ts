/**
 * @swagger
 * /api/v1/user/permissions:
 *   get:
 *     tags:
 *       - user
 *     operationId: getUserPermissions
 *     summary: Check user's access for a resource context
 *     description: Checks the current user's access permissions and role for a specific resource context (organization, project, city, or inventory). Returns access status, user role, organization ID, and the context that was checked. Supports checking at different hierarchy levels with inventory being the most specific. Requires authentication.
 *     parameters:
 *       - in: query
 *         name: organizationId
 *         required: false
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: projectId
 *         required: false
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: cityId
 *         required: false
 *         schema:
 *           type: string
 *           format: uuid
 *       - in: query
 *         name: inventoryId
 *         required: false
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: The user's access for the most specific context given (inventory, then city, then project, then organization). A user without access gets hasAccess false and userRole NO_ACCESS, not an error.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [data]
 *               properties:
 *                 data:
 *                   type: object
 *                   required: [hasAccess, userRole, organizationId, context]
 *                   properties:
 *                     hasAccess:
 *                       type: boolean
 *                     userRole:
 *                       type: string
 *                       enum: [ORG_ADMIN, PROJECT_ADMIN, COLLABORATOR, PUBLIC_READER, NO_ACCESS]
 *                       description: The user's role in this context. PUBLIC_READER is read access to a public inventory.
 *                     organizationId:
 *                       type: string
 *                       format: uuid
 *                       nullable: true
 *                       description: The organization that owns the context, or null without access.
 *                     context:
 *                       type: object
 *                       description: The one context that was checked.
 *                       properties:
 *                         organizationId:
 *                           type: string
 *                           format: uuid
 *                         projectId:
 *                           type: string
 *                           format: uuid
 *                         cityId:
 *                           type: string
 *                           format: uuid
 *                         inventoryId:
 *                           type: string
 *                           format: uuid
 *             examples:
 *               collaborator:
 *                 summary: A collaborator on a city
 *                 value:
 *                   data:
 *                     hasAccess: true
 *                     userRole: COLLABORATOR
 *                     organizationId: "2b1c7a4e-3f6d-4a8b-9c0d-1e2f3a4b5c6d"
 *                     context:
 *                       cityId: "4c5d6e7f-8a9b-4c0d-9e1f-2a3b4c5d6e7f"
 *               noAccess:
 *                 summary: No access to this project
 *                 value:
 *                   data:
 *                     hasAccess: false
 *                     userRole: NO_ACCESS
 *                     organizationId: null
 *                     context:
 *                       projectId: "7d8e9f0a-1b2c-4d3e-8f4a-5b6c7d8e9f0a"
 *       400:
 *         description: No resource ID provided.
 *       401:
 *         description: Authentication required.
 */
import { apiHandler } from "@/util/api";
import { NextResponse } from "next/server";
import { PermissionService } from "@/backend/permissions/PermissionService";
import { Roles, UserRole } from "@/util/types";
import { z } from "zod";
import createHttpError from "http-errors";

const permissionCheckSchema = z.object({
  organizationId: z.string().uuid().optional(),
  projectId: z.string().uuid().optional(),
  cityId: z.string().uuid().optional(),
  inventoryId: z.string().uuid().optional(),
});

export const GET = apiHandler(async (req, { session }) => {
  if (!session?.user) {
    throw new createHttpError.Unauthorized("Authentication required");
  }

  const searchParams = Object.fromEntries(req.nextUrl.searchParams.entries());
  const params = permissionCheckSchema.parse(searchParams);

  // Determine the most specific context provided
  const context = params.inventoryId
    ? { inventoryId: params.inventoryId }
    : params.cityId
      ? { cityId: params.cityId }
      : params.projectId
        ? { projectId: params.projectId }
        : params.organizationId
          ? { organizationId: params.organizationId }
          : null;

  if (!context) {
    throw new createHttpError.BadRequest(
      "At least one resource ID must be provided",
    );
  }

  try {
    // Use PermissionService to get user's role in this context
    // Only role and organization are returned, so skip loading the resource.
    // Admins keep the load: for them it is what turns a missing inventory
    // into NO_ACCESS, since they bypass the membership lookup.
    const access = await PermissionService.checkAccess(
      session,
      context,
      session.user.role === Roles.Admin ? {} : { excludeResource: true },
    );

    return NextResponse.json({
      data: {
        hasAccess: access.hasAccess,
        userRole: access.userRole,
        organizationId: access.organizationId,
        context: context,
      },
    });
  } catch {
    // User doesn't have access to this resource
    return NextResponse.json({
      data: {
        hasAccess: false,
        userRole: UserRole.NO_ACCESS,
        organizationId: null,
        context: context,
      },
    });
  }
});
