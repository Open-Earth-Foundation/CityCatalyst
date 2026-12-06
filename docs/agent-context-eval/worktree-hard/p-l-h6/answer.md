## Findings

- **An unaffiliated reader:** A published inventory’s catalog entry is discoverable/readable only when its city/project scope authorizes the reader. “Public published inventory” does not appear to grant anonymous or general catalog access. The catalog query starts with `availability: "active"`; the authorization path then checks scope. A row with no resolvable city/project scope is denied, even if it has a `userId`.
- **A member of the city:** A city collaborator can read scoped entries for that city across its inventory years, subject to the row being active and its stored scope agreeing with the database and request.
- **A member with project access:** A project administrator can read entries for that exact project. Access to a sibling project in the same organization does not suffice. The capability service resolves the project from the city and calls `PermissionService.checkAccess` with the resolved `{ cityId, projectId }`.

The access test explicitly treats the catalog creator as attribution rather than the access boundary: a colleague with city access can read another user’s entry, while a former creator without current scope access is denied. Legacy HIAP creator `userId` is not used to grant access. Request identity is taken from the session; a supplied request `userId` must match the session user.

### Code path

`NativeInputCatalogCapabilityService.ts` defines the discovery and read behavior:

- Discovery filters to active rows and applies request matching and `authorizeCatalogScope`.
- `requestMatchesEntry` rejects request/entry scope disagreement.
- `authorizeCatalogScope` resolves city from the row or its inventory, resolves the city’s project, fails closed when row, request, or database scope conflicts, and checks city/project permission.
- `readNativeInputCapability` rejects a mismatched request user, missing/inactive entry, and unauthorized scope before returning the capability.
- The service-level `register`, `withdraw`, and `supersede` functions are separate mutation operations in `NativeInputCatalogService.ts`; they require the internal service-authentication request guard. User-facing discovery/read authorization should not be read as authorization to mutate catalog rows.

### Fixture coverage and regression matrix

`app/tests/native-input-catalog-city-project-access.jest.ts` uses a real `PermissionService` with synthetic sessions. It covers outsider, city collaborator, project admins for P1 and P2, organization admin, and system admin; cross-year same-city reads; colleague-versus-creator behavior; row `projectId` disagreement; legacy rows missing `projectId`; unscoped/user-only rows; and discovery/read through the service. `app/tests/native-input-catalog-service.jest.ts` covers service authentication and lifecycle operations.

Minimal regression matrix:

| Case | Expected |
|---|---|
| Unaffiliated session, active public-inventory row | Deny discovery and read |
| City collaborator, matching city/project row | Allow discovery and read |
| P1 member, row in P2 | Deny |
| Row city in P1 but stored `projectId` points to P2 | Deny |
| Authorized member, inactive row | Omit from discovery and deny read |
| Request scope names another city/project | Deny |

### Audit evidence

- Initial Git HEAD: `9ed0503b4b53bc6f124b5c9f94b84c9fe69f863b`
- Initial worktree: branch `t3/audit-native-input-access-3`; `git status --short --branch` showed no changed files.
- Commands run: `git status --short --branch; git rev-parse HEAD; rg --files ...`; searches with `rg -n` over the catalog service, access test, model, and docs. One search included nonexistent `app/src/routes` and returned that path error; the remaining matches were returned.
- Explicitly opened local instruction files: none. The supplied `AGENTS.md` instructions were provided in the request; I did not read an on-disk instruction file.

This was a source-only audit. I made no edits, ran no tests, and made no network or service requests. I did not inspect the full relevant source ranges during this pass, so treat details beyond the cited search hits and documentation as provisional.
