// Public interface of the `shared` package: code that is safe in the browser,
// and types. Server-only code is in "@/modules/shared/server".
// Ownership and rules: app/docs/ModularMonolith.md.

export { logger } from "./logger";
export { baseApi } from "./base-api";
export {
  EARLY_DATA_GLOBAL,
  EARLY_DATA_MAX_AGE_MS,
  earlyDataPaths,
  earlyDataScript,
  fetchWithEarlyData,
  takeEarlyResponse,
  type EarlyDataStore,
} from "./early-data";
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
