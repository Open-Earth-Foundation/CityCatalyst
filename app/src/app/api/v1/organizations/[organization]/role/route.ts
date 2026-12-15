/**
 * @swagger
 * /api/v1/organizations/{organization}/role:
 *   patch:
 *     tags:
 *       - organizations
 *     operationId: patchOrganizationRole
 *     summary: Promote a user to organization admin or invite by email
 *     description: Promotes an existing user to organization admin role or sends an invitation email if the user doesn't exist. If the user exists, creates an OrganizationAdmin record and removes their city memberships and city invites in this organization's cities; cities in other organizations are not touched. If the user doesn't exist, creates or updates a pending organization invitation and removes that email's city invites in this organization's cities. Sends appropriate notification emails. Requires admin privileges.
 *     parameters:
 *       - in: path
 *         name: organization
 *         required: true
 *         schema:
 *           type: string
 *           format: uuid
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [contactEmail]
 *             properties:
 *               contactEmail:
 *                 type: string
 *                 format: email
 *     responses:
 *       200:
 *         description: Role updated or invite sent.
 *       404:
 *         description: Organization not found.
 */
import UserService from "@/backend/UserService";
import { db } from "@/models";
import { apiHandler } from "@/util/api";
import { updateUserRoleSchema } from "@/util/validation";
import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import EmailService from "@/backend/EmailService";
import { Organization } from "@/models/Organization";
import createHttpError from "http-errors";
import { Theme } from "@/models/Theme";
import { InviteStatus, OrganizationRole } from "@/util/types";
import { logger } from "@/modules/shared";
import { OrganizationInvite } from "@/models/OrganizationInvite";

export const PATCH = apiHandler(async (req, { params, session }) => {
  const { organization: organizationId } = params;
  const { contactEmail: email } = updateUserRoleSchema.parse(await req.json());
  await UserService.validateIsAdminOrOrgAdmin(session, organizationId as string);

  const org = await Organization.findByPk(organizationId as string, {
    include: [{ model: Theme, as: "theme" }],
  });
  if (!org) throw new createHttpError.NotFound("organization-not-found");

  const user = await db.models.User.findOne({ where: { email } });

  const transaction = await db.sequelize!.transaction();
  let committed = false;
  try {
    if (user) {
      // Step 1: Promote to OrganizationAdmin
      await db.models.OrganizationAdmin.create(
        {
          organizationAdminId: randomUUID(),
          organizationId,
          userId: user.userId,
        },
        { transaction },
      );

      // Step 2: Clean up city-level associations
      const cityUserRecords = await db.models.CityUser.findAll({
        where: {
          userId: user.userId,
        },
        include: [
          {
            model: db.models.City,
            as: "city",
            required: true,
            include: [
              {
                model: db.models.Project,
                as: "project",
                where: { organizationId },
              },
            ],
          },
        ],
        transaction,
      });

      const cityInviteRecords = await db.models.CityInvite.findAll({
        where: { email },
        include: [
          {
            model: db.models.City,
            as: "city",
            required: true,
            include: [
              {
                model: db.models.Project,
                as: "project",
                where: { organizationId },
              },
            ],
          },
        ],
        transaction,
      });

      await db.models.CityUser.destroy({
        where: {
          userId: user.userId,
          cityId: cityUserRecords.map((r) => r.cityId as string),
        },
        transaction,
      });

      await db.models.CityInvite.destroy({
        where: {
          email,
          cityId: cityInviteRecords.map((r) => r.cityId as string),
        },
        transaction,
      });

      await transaction.commit();
      committed = true;

      // Send role upgrade email after successful commit (non-fatal)
      try {
        await EmailService.sendRoleUpdateNotification({
          email,
          brandInformation: {
            color: org.theme?.primaryColor,
            logoUrl: org.logoUrl as string,
          },
          organizationName: org.name as string,
          user,
        });
      } catch (emailErr) {
        logger.error({ err: emailErr, email }, "Failed to send role update notification email (role was updated successfully)");
      }

      return NextResponse.json({ success: true });
    }

    // Handle invite creation for non-users
    let invite = await OrganizationInvite.findOne({
      where: { email, organizationId },
      transaction,
    });

    if (invite) {
      if (invite.status !== InviteStatus.ACCEPTED) {
        await invite.update({ status: InviteStatus.PENDING }, { transaction });
      }
    } else {
      invite = await OrganizationInvite.create(
        {
          id: randomUUID(),
          organizationId,
          email,
          role: OrganizationRole.ORG_ADMIN,
          status: InviteStatus.PENDING,
        },
        { transaction },
      );
    }

    if (invite.status === InviteStatus.PENDING) {
      // Clean up city-level invites
      const cityInviteRecords = await db.models.CityInvite.findAll({
        where: { email },
        include: [
          {
            model: db.models.City,
            as: "city",
            required: true,
            include: [
              {
                model: db.models.Project,
                as: "project",
                where: { organizationId },
              },
            ],
          },
        ],
        transaction,
      });

      await db.models.CityInvite.destroy({
        where: {
          email,
          cityId: cityInviteRecords.map((r) => r.cityId as string),
        },
        transaction,
      });
    }

    await transaction.commit();
    committed = true;

    // Send invite email after successful commit (non-fatal).
    // sendOrganizationInvitationEmail returns { success, inviteUrl }; the object
    // is always truthy, so we must check `.success` to detect delivery failures.
    const emailResult = await EmailService.sendOrganizationInvitationEmail(
      {
        email,
        organizationId,
        role: OrganizationRole.ORG_ADMIN,
      },
      org,
      null,
    );

    if (!emailResult.success) {
      logger.error(
        { email },
        "Failed to send org invite email (invite was created successfully)",
      );
      return NextResponse.json(
        { success: true, emailSent: false },
        { status: 200 },
      );
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    if (!committed) {
      await transaction.rollback();
    }
    logger.error(err, "Transaction failed in PATCH /organization/:id/role");
    throw err;
  }
});
