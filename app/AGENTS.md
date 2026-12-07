# app: domain notes

Only what the code and the checks do not say.

## Vocabulary

- GPC is the city greenhouse-gas protocol: Sector > SubSector > SubCategory, with Scope 1 (direct), 2 (indirect energy) and 3 (other indirect). An Inventory (GHGI) is one city's emissions for one year. ActivityValue is one data entry, GasValue its per-gas emissions, InventoryValue the aggregate per sub-category. The inventory's GWP version (AR5 or AR6) sets the CO2e conversion.
- HIAP: high-impact action prioritization. MEED: the hiap-meed prioritization methodology. CCRA and CRVA: climate risk assessment. CNB: Concept Note Builder. CA or Clima: the Climate Advisor service. eCRF and CIRIS: GPC Excel reporting formats. Locode: UN/LOCODE city id.

## Ownership and authorization

- CityCatalyst is the only writer of committed product data, permissions and version history. Climate Advisor owns chat threads and pre-commit draft state. Agent flows may read, explain and draft; product data changes only after an explicit user confirmation, and the confirmation shows the same change summary that version history will keep.
- Tokens identify a user; they never grant rights. `apiHandler` does not enforce authentication: a non-public route rejects a null session itself and then checks access.
- Roles nest: org admin > project admin > collaborator. A new permission goes to every higher role. There is no city-admin role.
- Anyone can override client feature flags from localStorage. Gate anything server-side or security-relevant with `hasServerFeatureFlag`.
- NativeInputCatalog rows are pointers. They never grant access, never carry S3 keys, and are visible to everyone with access to the row's city and project, not only to their creator. HIAP-MEED data is legally restricted: never public, exported or downloadable.
- Climate Advisor never receives S3 keys or signed URLs; it reads documents through CityCatalyst capabilities. The browser reaches Climate Advisor and hiap-meed only through CityCatalyst routes.

## Data rules

- User-owned rows that must outlive the user keep a null user id. New cross-package references keep the id column without a database foreign key.
- Every imported value stays traceable to its source document. Withdrawing or deleting a document never changes imported values; removing values is a separate, confirmed action recorded in version history.
- Batch import is orchestration over the single-file path, never a second importer. A format that would need an LLM to map fails in bulk mode instead of inventing a mapping.
- For GPC reference and scope conflicts, the database catalogue is authoritative over the static reference table.
- Never POST to webhook subscribers inside a request; enqueue to the outbox. A webhook payload may only gain fields; any other change is a new event type.
- A public API endpoint is removed only after a deprecation window with Deprecation and Sunset headers.
- Changing `OAUTH_ISSUER` or `OAUTH_AUDIENCE` in a live environment invalidates every issued token.
- HIAP accepts one bulk prioritization job system-wide, and one failing city fails the whole batch.

## Structure

- `src/modules/<package>` is the modular monolith: browser-safe exports in `index.ts`, server-only code in `server.ts`. Route files stay thin: parse, authorize, call one package or backend service, return JSON.
- Add or change translation keys in `locales/en` only; a workflow translates the other locales.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
