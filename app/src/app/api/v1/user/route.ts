/**
 * @swagger
 * /api/v1/user:
 *   get:
 *     tags:
 *       - user
 *     operationId: getUser
 *     summary: Get current user info
 *     description: Retrieves information about the currently authenticated user including user ID, name, email, role, title, preferred language, and default inventory and city IDs. Requires authentication. Returns user data wrapped in a data object.
 *     responses:
 *       200:
 *         description: User info returned.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               required: [data]
 *               properties:
 *                 data:
 *                   type: object
 *                   required: [userId, role]
 *                   properties:
 *                     userId:
 *                       type: string
 *                       format: uuid
 *                       description: The user id. Equals sub in platform identity tokens.
 *                     name:
 *                       type: string
 *                       nullable: true
 *                     email:
 *                       type: string
 *                       format: email
 *                       nullable: true
 *                     role:
 *                       type: string
 *                       enum: [admin, user]
 *                       description: The platform role. admin is an Open Earth Foundation administrator.
 *                     title:
 *                       type: string
 *                       nullable: true
 *                     preferredLanguage:
 *                       type: string
 *                       nullable: true
 *                     numberFormat:
 *                       type: string
 *                       nullable: true
 *                     defaultInventoryId:
 *                       type: string
 *                       format: uuid
 *                       nullable: true
 *                     defaultCityId:
 *                       type: string
 *                       format: uuid
 *                       nullable: true
 *             examples:
 *               user:
 *                 summary: A signed-in user
 *                 value:
 *                   data:
 *                     userId: "11111111-1111-4111-8111-111111111111"
 *                     name: "Example User"
 *                     email: "user@example.org"
 *                     role: user
 *                     title: "Sustainability lead"
 *                     preferredLanguage: en
 *                     numberFormat: "en-US"
 *                     defaultInventoryId: "9e0f1a2b-3c4d-4e5f-8a6b-7c8d9e0f1a2b"
 *                     defaultCityId: "4c5d6e7f-8a9b-4c0d-9e1f-2a3b4c5d6e7f"
 *       401:
 *         description: Unauthorized.
 *       404:
 *         description: User not found.
 */
import { db } from "@/models";
import { apiHandler } from "@/util/api";
import createHttpError from "http-errors";
import { NextResponse } from "next/server";
import { z } from "zod";
import UserService from "@/backend/UserService";

export const GET = apiHandler(async (_req: Request, context) => {
  if (!context.session) {
    throw new createHttpError.Unauthorized("Unauthorized");
  }

  const user = await db.models.User.findOne({
    attributes: [
      "userId",
      "name",
      "defaultInventoryId",
      "defaultCityId",
      "role",
      "email",
      "title",
      "preferredLanguage",
      "numberFormat",
    ],
    where: {
      userId: context.session.user.id,
    },
  });
  if (!user) {
    throw new createHttpError.NotFound("User not found");
  }

  return NextResponse.json({ data: user });
});

const updateUserRequest = z.object({
  defaultInventoryId: z.string().uuid(),
  defaultCityId: z.string().uuid(),
});

/**
 * @swagger
 * /api/v1/user:
 *   patch:
 *     tags:
 *       - user
 *     operationId: patchUserDefaults
 *     summary: Update default inventory and city for current user
 *     description: Updates the default inventory and city for the current user. These defaults are used when the user accesses the application without specifying a particular inventory or city. Only updates if the user has access to the specified inventory. Requires authentication.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [defaultInventoryId, defaultCityId]
 *             properties:
 *               defaultInventoryId:
 *                 type: string
 *                 format: uuid
 *               defaultCityId:
 *                 type: string
 *                 format: uuid
 *     responses:
 *       200:
 *         description: Defaults updated.
 *       401:
 *         description: Unauthorized.
 *       404:
 *         description: User not found.
 */
export const PATCH = apiHandler(async (req: Request, context) => {
  const body = updateUserRequest.parse(await req.json());
  if (!context.session) {
    throw new createHttpError.Unauthorized("Unauthorized");
  }

  let inventory;
  try {
    inventory = await UserService.findUserInventory(
      body.defaultInventoryId,
      context.session,
    );
  } catch {
    // we will arrive here if a logged in user attempts to access a public view of an inventory they are not part of.
    // It's not an error, but we don't want to update the user's default inventory in this case.
  }
  if (inventory) {
    const user = await db.models.User.update(
      {
        defaultInventoryId: body.defaultInventoryId,
        defaultCityId: body.defaultCityId,
      },
      {
        where: {
          userId: context.session.user.id,
        },
      },
    );
    if (!user) {
      throw new createHttpError.NotFound("User not found");
    }
  }
  return NextResponse.json({ success: true });
});
