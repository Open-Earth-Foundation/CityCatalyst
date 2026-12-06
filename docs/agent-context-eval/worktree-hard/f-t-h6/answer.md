The intended rule is that **a public inventory does not make its Native Input Catalog entries public**. Catalog access is based on the city and its project, rather than the identity of the person who created the entry.

- An **unaffiliated reader**, including an authenticated outsider, cannot discover or read catalog entries merely because the inventory is public and published. An unauthenticated caller also fails the catalog routes’ session requirement.
- A **member of the entry’s city** can discover and read authorized active entries for that city, including entries created by a colleague and entries from different inventory years in the same city.
- A **project administrator** can access entries in their own project. Administration of a sibling project is insufficient. Organization administrators and system administrators also pass the relevant checks. The fixture establishes project-*administrator* access; it does not establish that every kind of project membership grants access.

The source contract and rationale are recorded in [NativeInputCatalog.md]([local path]/docs/NativeInputCatalog.md:140).

The internal Climate Advisor [discovery route]([local path]/app/src/app/api/v1/internal/ca/capabilities/native-inputs/discover/route.ts:52) and [read route]([local path]/app/src/app/api/v1/internal/ca/capabilities/native-inputs/read/route.ts:49) require the integration and service request checks as well as a session user. If a request supplies a user ID, it must match that session. The catalog service then checks the requested scope against the entry, resolves the city and its project from the database, and rejects inconsistent row or request scope. It calls `PermissionService.checkAccess` with the city and project, deliberately omitting inventory ID so the public-inventory permission path cannot grant catalog access. The stored creator ID is not an ownership restriction. See [NativeInputCatalogCapabilityService.ts]([local path]/app/src/backend/NativeInputCatalogCapabilityService.ts:281) and [PermissionService.ts]([local path]/app/src/backend/permissions/PermissionService.ts:52).

Discovery selects active candidates and authorizes them individually. Selected reads recheck availability and authorization; unavailable or unauthorized entries return the same `capability_unavailable` result as a missing entry. These read capabilities are distinct from catalog mutations: registration, withdrawal, supersession, and reconciliation use internal routes guarded by `requireNativeInputCatalogServiceRequest`, rather than treating a reader’s catalog access as permission to mutate. See [NativeInputCatalogService.ts]([local path]/app/src/backend/NativeInputCatalogService.ts:213).

The main integration fixture is [native-input-catalog-city-project-access.jest.ts]([local path]/app/tests/native-input-catalog-city-project-access.jest.ts:281): it covers city collaborators, project administrators, the public-inventory outsider, legacy creator metadata, cross-year access, mismatched scope, and discovery. [native-input-catalog-capability-service.jest.ts]([local path]/app/tests/native-input-catalog-capability-service.jest.ts:101) covers withdrawn entries in discovery and selected reads.

A minimal regression matrix should exercise both discovery and selected read:

| Case | Expected |
|---|---|
| Unaffiliated caller; public published inventory | Omitted; read unavailable |
| City collaborator; active entry in that city | Listed and readable, including another year |
| Administrator of the entry’s project | Listed and readable |
| Administrator of a sibling project | Omitted; read unavailable |
| Row or request names a mismatched city or project | Omitted; read unavailable |
| Authorized caller; withdrawn or otherwise inactive entry | Omitted; read unavailable |
| Missing entry versus unauthorized or inactive entry | Same selected-read unavailable response |

Initial local state: branch `t3/audit-native-input-access`, HEAD `c79b92069e47ea5a0127f62b72710441a1433b9d`; `git status --short --branch` showed no changes. I explicitly opened [app/AGENTS.md]([local path]/app/AGENTS.md) and followed the instructions supplied in the request. The audit used local `git`, `rg`, and PowerShell file reads; no tests were run, files edited, or services contacted.
