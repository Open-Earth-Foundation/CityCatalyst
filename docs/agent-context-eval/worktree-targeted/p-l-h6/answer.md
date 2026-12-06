## Findings

- **Initial Git HEAD:** `811cce4589105a29af68390257c30a1c9f2a9818` on branch `t3/h6-research-brief-1`. The worktree was clean.
- **Repo instructions read:** `app/AGENTS.md`. No repository-root `AGENTS.md` was found. Other feature-specific instruction files were not read.
- **Tests run:** None. This was a source audit; the access test uses the database and test setup, and I did not run it.

### Intended access behavior

- **Unaffiliated reader:** Even when the inventory is public, an outsider cannot discover or read its Native Input Catalog entries. Public inventory visibility does not grant catalog capability access.
- **Member of the city:** A city collaborator can discover and read active entries scoped to that city and its project, including entries created by another user and rows for multiple years. The creator’s `userId` does not control access.
- **Member with project access:** A project administrator can discover and read entries in their authorized project. The project-specific fixture verifies that a P1 administrator sees P1 entries and a P2 administrator sees none.

### How the checks flow

The internal `native-inputs/discover` and `native-inputs/read` routes require a user-scoped session and pass request filters, including optional city/project IDs, to `NativeInputCatalogCapabilityService`. The service rejects a missing session and rejects a supplied `userId` that differs from the authenticated session user. The route/service boundary therefore binds authorization to the authenticated user; callers do not gain access by choosing another user ID.

For discovery, the service queries only rows whose availability is `active`. It uses requested scope fields to narrow candidates, then checks each candidate’s scope and calls `authorizeCatalogScope` before projecting it into the result. That authorization checks city, project, organization, and inventory access through `PermissionService`. A row whose project conflicts with its city, whose inventory belongs to a different city, or whose requested scope mismatches is denied. Discovery filters inaccessible entries rather than returning them.

For a selected read, the service loads the entry by catalog ID and requires it to be active, its capability to match the entry, and an adapter to exist. It authorizes the entry’s scope before probing readiness or executing the adapter. Unauthorized, missing, inactive, or otherwise unavailable entries receive the same `404 capability_unavailable` result, avoiding a distinction between inaccessible and nonexistent entries.

The catalog registration and withdraw/supersede service functions also appear in `NativeInputCatalogService.ts`. This audit did not establish the authorization checks on every internal mutation route end to end; the capability discovery/read behavior above is the flow covered by the cited access fixture.

### Fixture coverage and minimal regression matrix

`app/tests/native-input-catalog-city-project-access.jest.ts` uses real database-backed `PermissionService` checks with synthetic sessions. It covers city collaborators reading colleague-created rows, project-admin scoping, public-inventory outsider denial, mismatched project/city and inventory/city rows, mismatched request scope, inactive discovery behavior via active-only querying, and unauthorized-read equivalence to a missing entry.

A compact regression matrix:

| Caller and row | Operation | Expected |
|---|---|---|
| Unaffiliated outsider; public inventory, active row | Discover | No entry |
| Unaffiliated outsider; same row | Read | `404 capability_unavailable` |
| City member; matching city/project, active row created by another user | Discover and read | Allowed |
| Project member; row in their project | Discover and read | Allowed |
| Project member; row in another project | Discover and read | Denied |
| Authorized member; row project conflicts with its city | Discover and read | Denied |
| Authorized member; row inventory belongs to another city | Discover and read | Denied |
| Otherwise authorized member; inactive row | Discover and read | Denied |

No files were changed.
