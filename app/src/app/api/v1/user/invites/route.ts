/**
 * @swagger
 * /api/v1/user/invites:
 *   get:
 *     tags:
 *       - user
 *       - invites
 *     operationId: getUserInvites
 *     summary: List city invites sent by current user
 *     description: Retrieves all city invitations sent by the current user. Automatically updates invites that have been pending for more than 30 days to EXPIRED status. Returns invite details including associated cities and user information. Requires authentication.
 *     parameters:
 *       - in: query
 *         name: inviteId
 *         required: false
 *         schema:
 *           type: string
 *           format: uuid
 *     responses:
 *       200:
 *         description: Invites returned with status updates.
 *       401:
 *         description: Not signed in.
 */
import { db } from "@/models";
import { apiHandler } from "@/util/api";
import { CreateUsersInvite } from "@/util/validation";
import { randomUUID } from "crypto";
import createHttpError from "http-errors";
import { NextResponse } from "next/server";
import jwt from "jsonwebtoken";
import { sendEmail } from "@/modules/shared/server";
import { render } from "react-email";
import { InviteUserToMultipleCitiesTemplate } from "@/lib/emails/InviteUserToMultipleCitiesTemplate";
import { Op } from "sequelize";
import { logger } from "@/modules/shared";
import { InviteStatus, Roles } from "@/util/types";

import { subDays } from "date-fns";
import EmailService from "@/backend/EmailService";

export const GET = apiHandler(async (req, { session, searchParams }) => {
  if (!session) {
    throw new createHttpError.Unauthorized("Not signed in");
  }

  const invites = await db.models.CityInvite.findAll({
    where: {
      invitingUserId: session?.user.id,
      inviteId: !!searchParams.inviteId ? searchParams.inviteId : undefined, // only filter if not empty
      status: { [Op.ne]: InviteStatus.CANCELED },
    },
    include: [
      {
        model: db.models.City,
        as: "cityInvites",
        required: true,
      },
      {
        model: db.models.User,
        as: "user",
        required: false,
        attributes: ["userId", "name", "email", "role"],
      },
    ],
  });

  const now = new Date();

  for (const invite of invites) {
    if (
      invite.status === InviteStatus.PENDING &&
      new Date(invite.lastUpdated!) < subDays(now, 30)
    ) {
      invite.status = InviteStatus.EXPIRED;
      await invite.save();
    }
  }

  return NextResponse.json({ data: invites });
});

/**
 * @swagger
 * /api/v1/user/invites:
 *   post:
 *     tags:
 *       - user
 *       - invites
 *     operationId: postUserInvites
 *     summary: Invite users to multiple cities
 *     description: Sends city invitations to one or more email addresses for multiple cities. Creates or updates invitation records and sends invitation emails with verification tokens. Validates that the user has access to all specified cities (unless they are an admin). Supports organization branding in invitation emails. Requires authentication and access to all specified cities.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [emails, cityIds]
 *             properties:
 *               emails:
 *                 type: array
 *                 items:
 *                   type: string
 *                   format: email
 *               cityIds:
 *                 type: array
 *                 items:
 *                   type: string
 *                   format: uuid
 *     responses:
 *       200:
 *         description: Invites created and emails sent where possible.
 *       401:
 *         description: Not signed in.
 *       500:
 *         description: Something went wrong.
 */
export const POST = apiHandler(async (req, { session }) => {
  if (!session) {
    throw new createHttpError.Unauthorized("Not signed in");
  }
  const inviteRequest = CreateUsersInvite.parse(await req.json());
  const { invites, cityIds, projectId } = inviteRequest;

  const cities = await db.models.City.findAll({
    where: { cityId: { [Op.in]: cityIds } },
    include: [
      {
        model: db.models.Project,
        as: "project",
        include: [
          {
            model: db.models.Organization,
            as: "organization",
            include: [
              {
                model: db.models.Theme,
                as: "theme",
                attributes: ["primaryColor"],
              },
            ],
          },
        ],
      },
    ],
  });

  const uniqueCityIds = [...new Set(cityIds)];
  if (cities.length !== uniqueCityIds.length) {
    throw new createHttpError.NotFound("City not found");
  }

  // every city must belong to the project the invite is issued for
  if (cities.some((city) => city.projectId !== projectId)) {
    throw new createHttpError.BadRequest("city-project-mismatch");
  }

  // Non-OEF admins need org admin rights over each city's organization, or a
  // direct membership in the city. A user can administer several organizations.
  if (session.user.role !== Roles.Admin) {
    const [orgAdminships, cityMemberships] = await Promise.all([
      db.models.OrganizationAdmin.findAll({
        where: { userId: session.user.id },
        attributes: ["organizationId"],
      }),
      db.models.CityUser.findAll({
        where: { userId: session.user.id, cityId: { [Op.in]: uniqueCityIds } },
        attributes: ["cityId"],
      }),
    ]);
    const adminOrgIds = new Set(orgAdminships.map((a) => a.organizationId));
    const memberCityIds = new Set(cityMemberships.map((m) => m.cityId));
    const hasAccess = cities.every(
      (city) =>
        adminOrgIds.has(city.project?.organizationId) ||
        memberCityIds.has(city.cityId),
    );
    if (!hasAccess) {
      throw new createHttpError.NotFound("City not found");
    }
  }

  let emailBranding: { logoUrl: string; color: string } | null = null;
  const organizationIds = new Set(
    cities
      .map((city) => city.project?.organization?.organizationId)
      .filter(Boolean),
  );

  if (organizationIds.size > 1) {
    logger.warn(
      { cityIds },
      "Multiple organizations found for invites, cannot apply branding to email",
    );
  } else if (organizationIds.size === 1) {
    const organization = cities[0]?.project?.organization;
    if (organization) {
      emailBranding = {
        logoUrl: organization.logoUrl ?? "",
        color: organization.theme?.primaryColor,
      };
    }
  }

  if (!process.env.VERIFICATION_TOKEN_SECRET) {
    logger.error("Need to assign VERIFICATION_TOKEN_SECRET in env!");
    throw createHttpError.InternalServerError("Configuration error");
  }

  const failedInvites: { email: string; cityIds: string[] }[] = [];
  const inviteUrls: Record<string, string> = {};
  const emailFailures: string[] = [];
  const inviteId = randomUUID();

  await Promise.all(
    invites.map(async ({ email, role }) => {
      const inviteData = { email, cityIds };
      try {
        const invitationCode = jwt.sign(
          { email, reason: "invite", role, projectId, inviteId },
          process.env.VERIFICATION_TOKEN_SECRET!,
          {
            expiresIn: "30d",
          },
        );
        await Promise.all(
          cityIds.map(async (cityId) => {
            const existingInvite = await db.models.CityInvite.findOne({
              where: { email, cityId },
            });

            if (existingInvite) {
              if (existingInvite.status !== InviteStatus.ACCEPTED) {
                await existingInvite.update({
                  status: InviteStatus.PENDING,
                });
              }
              return existingInvite;
            } else {
              const invite = await db.models.CityInvite.create({
                id: randomUUID(),
                cityId,
                email,
                inviteId,
                invitingUserId: session.user.id,
              });

              if (!invite) {
                failedInvites.push({ email, cityIds: [cityId] });
                logger.error({ cityId, email }, "error creating invite");
              }
              return invite;
            }
          }),
        );
        // Check if invited user exists then flag that user if they don't exist in the database

        const doesInvitedUserExist = await db.models.User.findOne({
          where: { email },
        });
        const host = process.env.HOST ?? "http://localhost:3000";
        const params = new URLSearchParams();

        // Add query parameters
        params.set("inviteType", "city");
        params.set("inviteId", inviteId);
        params.set("token", invitationCode);
        params.set("email", email);
        params.set(
          "doesInvitedUserExist",
          doesInvitedUserExist ? "true" : "false",
        );
        const url = `${host}/user/invites?${params.toString()}`;
        inviteUrls[email] = url;

        // Get the inviting user's preferred language
        const invitingUser = await db.models.User.findByPk(session.user.id);

        const html = await render(
          InviteUserToMultipleCitiesTemplate({
            url,
            email,
            cities: cities,
            language: invitingUser?.preferredLanguage,
            ...(emailBranding
              ? {
                  brandInformation: emailBranding,
                }
              : {}),
          }),
        );
        const translatedSubject = (
          await EmailService.getTranslation(
            invitingUser,
            "invite-multiple.subject",
          )
        ).subject;

        // Email is best-effort: invite URL is still returned for clipboard copy.
        // sendEmail throws on failure, so catch here to avoid failing the invite.
        try {
          await sendEmail({
            to: email!,
            subject: translatedSubject,
            html,
          });
        } catch (error) {
          emailFailures.push(email);
          logger.warn(
            { email, cityIds, error },
            "Invitation email could not be sent; invite was created and URL is available",
          );
        }
      } catch (error) {
        failedInvites.push(inviteData);
        logger.error({ inviteData, error }, "error in invites/route POST: ");
      }
    }),
  );
  if (failedInvites.length > 0) {
    throw new createHttpError.InternalServerError("Something went wrong");
  }
  return NextResponse.json({
    success: failedInvites.length === 0,
    inviteUrls,
    emailFailures,
  });
});
