The intended boundary is **city and project access for Native Input Catalog data**, even when the underlying inventory is public. An unaffiliated reader may pass the general public-inventory access check, but cannot discover or read its catalog inputs. A city collaborator or administrator of the exact project can read the city’s catalog inputs across inventory years; the creator’s identity alone does not grant access. The documented rationale includes protecting HIAP-MEED data. [Catalog access decision]([local path]/docs/NativeInputCatalog.md:140)

The internal discovery and selected-read routes require the Climate Advisor integration and service request checks, plus a session with a user ID. If the request supplies a user ID, it must match the session. Both pass that session and the requested scope to the capability service. [Discovery route]([local path]/app/src/app/api/v1/internal/ca/capabilities/native-inputs/discover/route.ts:52), [read route]([local path]/app/src/app/api/v1/internal/ca/capabilities/native-inputs/read/route.ts:49)

For city-scoped rows, authorization resolves the city and its project from the database, checks the row’s inventory and stored scope against that relationship, and rejects conflicting request scope. It then checks access using city and project, without passing inventory to the permission service; therefore the latter’s public-inventory branch does not grant catalog access. Discovery filters to active rows and omits unauthorized entries. Selected reads reject inactive or unauthorized entries with the same unavailable result used for missing entries. [Capability service]([local path]/app/src/backend/NativeInputCatalogCapabilityService.ts:281), [permission service]([local path]/app/src/backend/permissions/PermissionService.ts:192)

The inspected catalog routes expose discovery and bounded reads; they do not establish authorization for mutations. Separately, `canEditInventory` delegates to `canAccessInventory` in the permission service, so mutation callers must be assessed individually rather than assumed to inherit the catalog’s stricter city/project rule. [Permission service]([local path]/app/src/backend/permissions/PermissionService.ts:383)

A minimal regression matrix should cover:

| Case | Discovery | Selected read |
|---|---|---|
| Unaffiliated user, public inventory | Omitted | Unavailable |
| City collaborator, matching city/project | Listed | Allowed |
| Admin of matching project | Listed | Allowed |
| Admin of sibling project, or mismatched requested/stored city or project | Omitted | Unavailable |
| Authorized user, withdrawn input | Omitted | Unavailable |

The database-backed [city/project access fixtures]([local path]/app/tests/native-input-catalog-city-project-access.jest.ts:277) cover roles, public inventory, scope mismatches, discovery and the unavailable response. [Capability-service fixtures]([local path]/app/tests/native-input-catalog-capability-service.jest.ts:101) cover withdrawn inputs.

Initial Git HEAD: `811cce4589105a29af68390257c30a1c9f2a9818`. I read [app/AGENTS.md]([local path]/app/AGENTS.md). This was a source audit; I did not run tests, modify files, or make network requests.
