// Server-only interface of the `shared` package. Client Components import
// "@/modules/shared" instead. Ownership and rules: app/docs/ModularMonolith.md.
import "server-only";

export * from "./llm";
export * from "./mail";
export { RuntimeEnvScript } from "./runtime-env";
export { default as serverI18n } from "./i18n/server";
