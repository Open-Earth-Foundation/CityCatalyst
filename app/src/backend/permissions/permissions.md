# Roles and Permissions System

How `PermissionService` resolves access for the `Organization → Project → City → Inventory` hierarchy, and the rules that callers must apply on top of it. Method signatures, enums and options are in `PermissionService.ts`, `PermissionTypes.ts`, `ResourceLoader.ts` and the role enums exported from `@/util/types`. These helpers are building blocks: each route still decides which helper and which context it needs.

## Access resolution

`PermissionService.checkAccess` follows this order:

1. For an unauthenticated inventory request, try public access unless `allowPublicRead: false`.
2. Without a session user, throw 401 (`Authentication required`).
3. A global `Roles.Admin` returns `ORG_ADMIN` without membership or active-organization checks.
4. For an authenticated non-admin inventory request, try public access first too.
5. Otherwise `checkUserAccess` resolves the organization (`PermissionResolver.resolveOrganizationId`, first of organization, project, city, inventory), optionally checks `requireActive`, and asks `RoleChecker.getUserRoleInOrganization` for the highest role.

`RoleChecker` checks organization admin, then project admin, then collaborator. The project-admin check uses `context.projectId` when it is given and otherwise matches a project admin of any project in the organization. The collaborator check uses `context.cityId` when it is given and otherwise matches a collaborator of any city in the organization. Resolving the organization from a city or inventory does not add the project or city to that context.

The context therefore decides the scope of the result; it is not only the performance shortcut that the `RoleChecker` comments describe. Handlers that must limit access to assigned projects or cities must pass the narrower IDs and validate the resource's ancestry and membership themselves; an organization-level role result is not proof of that. When a handler receives several IDs, it must also check that they belong to the same hierarchy.

## Public inventory reads and writes

An inventory with `isPublic` grants `PUBLIC_READER` by default, to anonymous and authenticated non-admin users alike. Public access is checked before membership and before `requireActive`.

- For a membership-only check, pass `{ allowPublicRead: false }` to `canAccessInventory`. This turns off the public short-circuit; the scope rules above still apply.
- Write handlers must check resource membership and the operation's role, and pass `allowPublicRead: false`.
- Because public access comes first, a real organization admin opening a public inventory resolves as `PUBLIC_READER`, so `canDeleteInventory`, which requires `ORG_ADMIN` and takes no options, rejects them with 403 on a public inventory.

## Options and errors

`requireActive` is opt-in (`canCreateCity` enables it) and is separate from the frozen-organization mutation check in `app/src/util/api.ts`, which has its own exceptions; neither applies to every permission check. Missing resources normally produce typed 404s from `app/src/util/permission-errors.ts`, but the inventory loader in `ResourceLoader.ts` throws a plain error when no inventory exists, for example on the global-admin path.
