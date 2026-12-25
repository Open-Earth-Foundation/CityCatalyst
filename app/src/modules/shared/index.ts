// Public interface of the `shared` package: code that is safe in the browser,
// and types. Server-only code is in "@/modules/shared/server".
// Allowed dependencies between packages: MODULE_DEPS in app/eslint.config.mjs.

export { logger } from "./logger";
export { baseApi } from "./base-api";
export * from "./feature-flags";
export {
  env,
  getPublicRuntimeEnv,
  PUBLIC_RUNTIME_ENV_KEYS,
  type PublicRuntimeEnvKey,
} from "./runtime-env";
export * from "./errors/custom-invite-error";
export * from "./errors/manual-input-error";
export * from "./errors/organization-error";
export { fallbackLng, languages, defaultNS, getOptions } from "./i18n/settings";
export { getTranslationFromDict } from "./i18n/dict";
export * from "./types";
export { namespacesForPath } from "./i18n/preload";
