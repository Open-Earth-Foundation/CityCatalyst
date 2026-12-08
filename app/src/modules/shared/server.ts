// Server-only interface of the `shared` package. Client Components import
// "@/modules/shared" instead. Ownership and rules: app/docs/ModularMonolith.md.

export * from "./llm";
export * from "./mail";
export { RuntimeEnvScript } from "./runtime-env/RuntimeEnvScript";
export { default as serverI18n } from "./i18n/server";
