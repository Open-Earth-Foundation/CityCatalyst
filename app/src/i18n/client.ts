// Transitional re-export (CC-1312). The code lives in src/modules/shared/i18n.
// The client hook is not in a front door yet: it initialises i18next when
// loaded, so it stays here until shared gets a client entry point.
// eslint-disable-next-line no-restricted-imports
export { useTranslation } from "@/modules/shared/i18n/client";
