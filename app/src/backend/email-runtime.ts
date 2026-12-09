// Everything needed to render and send an email. EmailService,
// NotificationService and ActionPlanEmailService load this module on the first
// email, so react-email, nodemailer, the templates and the email locale
// bundles stay out of memory in routes and cron ticks that never send one.
export { render } from "react-email";
export { sendEmail } from "@/lib/email";
export { default as i18next } from "@/i18n/server";
export { default as AccountFrozenNotificationTemplate } from "@/lib/emails/AccountFrozenNotificationTemplate";
export { default as AccountUnFrozenNotificationTemplate } from "@/lib/emails/AccountUnFrozenNotificationTemplate";
export { default as ActionPlanReadyTemplate } from "@/lib/emails/ActionPlanReadyTemplate";
export { default as AdminInviteAcceptedTemplate } from "@/lib/emails/AdminInviteAcceptedTemplate";
export { default as AdminNotificationTemplate } from "@/lib/emails/AdminNotificationTemplate";
export { default as CitiesAddedToProjectNotificationTemplate } from "@/lib/emails/CitiesAddedToProjectNotification";
export { default as CitySlotChangedNotificationTemplate } from "@/lib/emails/CitySlotChangedNotification";
export { default as confirmRegistrationTemplate } from "@/lib/emails/confirmRegistrationTemplate";
export { default as ForgotPasswordTemplate } from "@/lib/emails/ForgotPasswordTemplate";
export { default as HiapRankingReadyTemplate } from "@/lib/emails/HiapRankingReadyTemplate";
export { default as InviteToOrganizationTemplate } from "@/lib/emails/InviteToOrganizationTemplate";
export { default as InviteUserTemplate } from "@/lib/emails/InviteUserTemplate";
export { default as InviteUserToMultipleCitiesTemplate } from "@/lib/emails/InviteUserToMultipleCitiesTemplate";
export { default as ProjectCreatedNotificationTemplate } from "@/lib/emails/ProjectCreatedNotificationTemplate";
export { default as ProjectDeletedNotificationTemplate } from "@/lib/emails/ProjectDeletedNotificationTemplate";
export { default as RemoveUserFromMultipleCitiesTemplate } from "@/lib/emails/RemoveUsersFromMultipleCities";
export { default as RoleUpdateNotificationTemplate } from "@/lib/emails/RoleUpdateNotificationTemplate";
