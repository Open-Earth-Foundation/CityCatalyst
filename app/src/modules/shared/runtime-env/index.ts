// Browser-safe part of runtime-env. RuntimeEnvScript imports next/server, so
// it is exported from "@/modules/shared/server" only.
export { env } from "./env";
export {
  getPublicRuntimeEnv,
  PUBLIC_RUNTIME_ENV_KEYS,
  type PublicRuntimeEnvKey,
} from "./keys";
