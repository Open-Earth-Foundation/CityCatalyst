# Roles and Permissions System

## Scope and hierarchy

This document describes the current permission helpers, rather than a guarantee that every route enforces the same policy. The resource hierarchy is:

```text
Organization → Project → City → Inventory
```

All paths below are relative to the repository root.

## Roles

`app/src/util/types.ts` defines three distinct enums:

- `Roles`: global account roles `User = "user"` and `Admin = "admin"`.
- `OrganizationRole`: `COLLABORATOR = "collaborator"`, `ADMIN = "admin"`, and `ORG_ADMIN = "org_admin"`; this is distinct from the resolved permission role.
- `UserRole`: resolved roles `ORG_ADMIN`, `PROJECT_ADMIN`, `COLLABORATOR`, `PUBLIC_READER`, and `NO_ACCESS` (values match their names).

Membership is stored in `OrganizationAdmin` (`organizationAdminId`, `organizationId`, `userId`), `ProjectAdmin` (`projectAdminId`, `projectId`, `userId`), and `CityUser` (`cityUserId`, `cityId`, `userId`). Inventories inherit membership through their city; there is no direct inventory membership role in this service.

The intended membership scope is organization-wide for organization admins, assigned projects for project admins, and assigned cities for collaborators. Users may hold different memberships in different organizations. The implementation limitations below matter when enforcing that scope.

## Permission API

Import `PermissionService` from `@/backend/permissions/PermissionService`.
Its methods return `Promise<ResourceAccess>` on success and throw on denial; there is no action-enum/boolean `checkPermission(userId, action, context)` API.

`PermissionContext` accepts optional `organizationId`, `projectId`, `cityId`, and `inventoryId`. `ResourceAccess` contains `hasAccess`, `userRole`, `organizationId`, and an optional loaded `resource`. See `app/src/backend/permissions/PermissionTypes.ts`.

| Method | Role requirement after `checkAccess` |
| --- | --- |
| `canAccessOrganization(session, organizationId, options?)` | `ORG_ADMIN` only |
| `canAccessProject(session, projectId, options?)` | `ORG_ADMIN` or `PROJECT_ADMIN` |
| `canCreateCity(session, projectId)` | Project access, with `requireActive: true` |
| `canAccessCity(session, cityId, options?)` | Any resolved membership role |
| `canCreateInventory(session, cityId)` | `ORG_ADMIN` or `PROJECT_ADMIN` |
| `canDeleteCity(session, cityId)` | `ORG_ADMIN` only |
| `canAccessInventory(session, inventoryId, options?)` | Membership access or permitted public read |
| `canEditInventory(session, inventoryId)` | Legacy alias of `canAccessInventory`; no additional write check |
| `canDeleteInventory(session, inventoryId)` | `ORG_ADMIN` only |

These are helper requirements, not a complete matrix for user management, project management, invitations, analytics, or settings. Those operations require inspection of their route/service checks.

## Access resolution and implementation limits

`PermissionService.checkAccess` follows this order:

1. For an unauthenticated inventory request, try public access unless `allowPublicRead: false`.
2. Without a session user, throw 401 (`Authentication required`).
3. A global `Roles.Admin` bypasses membership and active-organization checks, returning `ORG_ADMIN`. Its organization ID falls back to `"system"` if unresolved.
4. For authenticated non-admin inventory requests, try public access first too.
5. Otherwise call `checkUserAccess`, resolving organization context, optionally checking active status, and resolving membership.

`PermissionResolver.resolveOrganizationId` uses the first supplied context in this order: organization, project, city, inventory. It traverses parent associations as needed. It does not validate consistency between multiple supplied IDs. Unresolved organization context in the membership path produces 404 (`RESOURCE_NOT_FOUND`).

`RoleChecker.getUserRoleInOrganization` resolves the highest matching role:

1. Organization admin membership in the resolved organization.
2. Project admin membership in the explicit `projectId`, if supplied; otherwise membership in any project in the organization.
3. Collaborator membership in the explicit `cityId`, if supplied; otherwise membership in any city found by its organization-association query.
4. `NO_ACCESS`, which causes 403.

**Scope enforcement limitation:** city-only checks do not constrain the project-admin lookup to that city's project. Inventory-only checks do not constrain either lookup to that inventory's project/city. Resolving an organization from an inventory does not add those IDs to the role-checking context. Therefore these helpers alone do not establish strict assigned-project/assigned-city isolation for every call shape. Keep that isolation as the required policy and validate the actual resource ancestry and membership when implementing scoped operations; do not infer authorization merely from an organization-level role result.

## Public inventory reads and writes

An inventory with `isPublic` grants `PUBLIC_READER` through `checkAccess` by default, for anonymous users and authenticated non-admin users alike. Public access precedes membership resolution and the `requireActive` check. Its organization ID falls back to `"public"` if unresolved.

For a membership-only inventory check:

```typescript
await PermissionService.canAccessInventory(session, inventoryId, {
  allowPublicRead: false,
});
```

This disables public access; it does not repair the membership scope limitations described above. Writes must enforce the required resource membership and operation role. Do not use the legacy `canEditInventory` alias as proof of write authorization: it retains the default public-read behavior. Public inventory access does not imply public access to other product data.

`app/tests/api/PermissionService.jest.ts` contains role/method checks and verifies that disabling public reads rejects an outsider while allowing members. Those tests are not proof of isolation across every project/city context.

## Options, resource loading, and errors

- `requireActive` checks the resolved organization's `active` flag in the membership path. It is not enabled by default; `canCreateCity` enables it explicitly.
- Resources load by default. `includeResource: false` disables loading; `excludeResource: true` takes precedence. Loading is handled by `app/src/backend/permissions/ResourceLoader.ts`, with inventory → city → project → organization priority when multiple IDs exist.
- `PermissionHelpers` wraps access checks and returns typed resources, adding missing-resource checks. It is not an independent authorization policy.
- `app/src/util/permission-errors.ts` supplies error codes and messages via `http-errors`: normally 403, with explicit 404 for missing organization/resource cases. Global-admin bypass plus resource loading does not guarantee a standardized 404 for every missing resource; for example, the inventory loader throws a plain error when no inventory exists.
- `app/src/util/api.ts` separately enforces a frozen-organization mutation check based on route params. Its admin, invitation, and inventory-visibility exceptions are separate from `requireActive`. Neither mechanism should be described as universally applied to every permission check.

## Implementation references

- `app/src/backend/permissions/PermissionService.ts`: access flow and operation helpers.
- `app/src/backend/permissions/RoleChecker.ts`: role priority and context-dependent membership queries.
- `app/src/backend/permissions/PermissionResolver.ts`: organization ancestry and active-status checks.
- `app/src/backend/RoleBasedAccessService.ts`: direct organization/project/city membership lookups.
- `app/src/backend/permissions/PermissionHelpers.ts` and `ResourceLoader.ts`: resource wrappers and loading.
- `app/src/util/types.ts` and `app/src/util/permission-errors.ts`: role enums and permission errors.
