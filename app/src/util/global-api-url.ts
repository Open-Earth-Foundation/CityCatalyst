// Server code reads the Global API URL from here rather than from
// "@/services/api", whose RTK Query endpoint definitions are client data-layer
// code that server routes would otherwise load just for this constant.
// services/api.ts still exports its own GLOBAL_API_URL with the same value.
export const GLOBAL_API_URL =
  process.env.GLOBAL_API_URL || "https://api.citycatalyst.io";
