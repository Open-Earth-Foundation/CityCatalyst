/**
 * @swagger
 * /api/v1/user/access-status:
 *   get:
 *     tags:
 *       - user
 *     operationId: getUserAccessStatus
 *     summary: Get the current user’s access status across resources.
 *     description: Returns how the signed-in user takes part in organizations and projects. Checks are made in order and the first match wins - organization owner, then project admin, then collaborator on a city. organizationId and projectId are those of the match, or null when the user has none of these roles. Platform roles (admin, user) are in GET /api/v1/user. Response is wrapped in '{' data '}'.
 *     responses:
 *       200:
 *         description: Access status wrapped in data.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [data]
 *               properties:
 *                 data:
 *                   type: object
 *                   required: [isOrgOwner, isProjectAdmin, isCollaborator, organizationId, projectId]
 *                   properties:
 *                     isOrgOwner:
 *                       type: boolean
 *                       description: The user is an admin of an organization.
 *                     isProjectAdmin:
 *                       type: boolean
 *                       description: The user is an admin of a project. False when isOrgOwner is true.
 *                     isCollaborator:
 *                       type: boolean
 *                       description: The user is a member of a city. False when either admin flag is true.
 *                     organizationId:
 *                       type: string
 *                       format: uuid
 *                       nullable: true
 *                     projectId:
 *                       type: string
 *                       format: uuid
 *                       nullable: true
 *             examples:
 *               projectAdmin:
 *                 summary: A project admin
 *                 value:
 *                   data:
 *                     isOrgOwner: false
 *                     isProjectAdmin: true
 *                     isCollaborator: false
 *                     organizationId: "2b1c7a4e-3f6d-4a8b-9c0d-1e2f3a4b5c6d"
 *                     projectId: "7d8e9f0a-1b2c-4d3e-8f4a-5b6c7d8e9f0a"
 *               noRole:
 *                 summary: A user with no organization, project or city
 *                 value:
 *                   data:
 *                     isOrgOwner: false
 *                     isProjectAdmin: false
 *                     isCollaborator: false
 *                     organizationId: null
 *                     projectId: null
 *       401:
 *         description: Unauthorized.
 *       404:
 *         description: User not found.
 */
import { apiHandler } from "@/util/api";
import createHttpError from "http-errors";
import UserService from "@/backend/UserService";
import { NextResponse } from "next/server";

export const GET = apiHandler(async (_req: Request, context) => {
  if (!context.session) {
    throw new createHttpError.Unauthorized("Unauthorized");
  }

  const userId = context.session.user.id;

  const data = await UserService.findUserAccessStatus(userId);
  if (!data) {
    throw new createHttpError.NotFound("User not found");
  }

  return NextResponse.json({ data });
});
