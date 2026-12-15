# Roles and Permissions System

How `PermissionService` resolves access for the `Organization → Project → City → Inventory` hierarchy, and the rules that callers must apply on top of it. Method signatures, enums and options are in `PermissionService.ts`, `PermissionTypes.ts`, `ResourceLoader.ts` and the role enums exported from `@/util/types`. These helpers are building blocks: each route still decides which helper and which context it needs.

## Access resolution

`PermissionService.checkAccess` follows this order:

1. For an unauthenticated inventory request, try public access unless `allowPublicRead: false`.
2. Without a session user, throw 401 (`Authentication required`).
3. A global `Roles.Admin` returns `ORG_ADMIN` without membership or active-organization checks.
4. For an authenticated non-admin inventory request, try public access first too.
5. Otherwise `checkUserAccess` resolves the resource hierarchy, checks organization status when `requireActive` is set and asks `RoleChecker` for the highest applicable role.

Organization admins have access within their organization. Project admins have access within their assigned projects. Collaborators can edit inventories only in their assigned cities. For an inventory, derive the city, project and organization from the stored relationships. For a city, derive its project and organization the same way. A project-level check considers only collaborators assigned to a city in that project.

When a handler receives several IDs, verify they belong to the same hierarchy before using them together. A role on a parent resource alone cannot establish membership in a particular city.

## Public inventory reads and writes

An inventory with `isPublic` grants `PUBLIC_READER` by default, to anonymous and authenticated non-admin users alike. Public access is checked before membership and before `requireActive`.

- Use `canEditInventory` for writes. A membership check with `allowPublicRead: false` skips the public reader shortcut.
- Deletion requires `canDeleteInventory`, which checks for `ORG_ADMIN` even on a public inventory.
- A public reader can preview an ingest draft. Only an editor can take or refresh its lock.

## Options and errors

`requireActive` is opt-in (`canCreateCity` enables it) and is separate from the frozen-organization mutation check in `app/src/util/api.ts`, which has its own exceptions; neither applies to every permission check. Missing resources normally produce typed 404s from `app/src/util/permission-errors.ts`, but the inventory loader in `ResourceLoader.ts` throws a plain error when no inventory exists, for example on the global-admin path.
