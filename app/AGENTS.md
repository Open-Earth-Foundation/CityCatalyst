# app: rules the checks do not catch

Which checks to run is in the root [`AGENTS.md`](../AGENTS.md). Setup and local traps are in [`README.md`](./README.md).

- Roles nest: org admin > project admin > collaborator. A new permission goes to every higher role.
- A webhook payload may only gain fields; any other change is a new event type.
- A public API endpoint is removed only after a deprecation window with `Deprecation` and `Sunset` headers.
- Most models map timestamps to the columns `created` and `last_updated` (`createdAt: "created"`, `updatedAt: "last_updated"`), not `createdAt` / `updatedAt`. A few differ (for example `ActionPlan`, `GasToCO2Eq`, `FormulaInput`), so check the model's init options before querying or ordering by a timestamp.
- In browser code, read `NEXT_PUBLIC_*` values only through `env("NEXT_PUBLIC_…")` from `@/modules/shared`, never `process.env`, which is frozen at build time. A new key goes in `PUBLIC_RUNTIME_ENV_KEYS` (`src/modules/shared/runtime-env/keys.ts`) and in the deploy config.
- E2E: run `npm run build` first. Outside CI, Playwright reuses any server already on port 3000 (`E2E_PORT` changes the port) instead of starting `npm run start` with `PLAYWRIGHT_TEST=1` and the stub identity env. Stop a running dev server, or match its feature flags and expect rate limiting (429s). Playwright ignores `.env.local`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
