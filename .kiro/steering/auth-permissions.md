---
inclusion: fileMatch
fileMatchPattern: '{app/src/lib/auth*,app/src/proxy.ts,app/src/util/api.ts,app/src/hooks/useUserPermissions*}'
---

<!-- Mirrors .cursor/rules/auth-permissions.mdc — keep both in sync. Description: NextAuth authentication and permission patterns -->
# Authentication & Permissions

## NextAuth Configuration (src/lib/auth.ts)

- Provider: **identity** OAuth/OIDC provider (core-identity-service); sign-in through any other provider is rejected
- Strategy: **JWT** sessions
- Session type: `AppSession` with `user.id` and `user.role`

```typescript
import { Auth } from "@/lib/auth";
import createHttpError from "http-errors";
import { Roles } from "@/util/types";

// Server-side (API routes, server components)
const session = await Auth.getServerSession();
if (!session) throw new createHttpError.Unauthorized();
const userId = session.user.id;
const isAdmin = session.user.role === Roles.Admin;
```

## API Route Auth

`apiHandler` in `app/src/util/api.ts` resolves authentication as follows:
1. A route's `authenticateRequest` option, when supplied, replaces default authentication.
2. Otherwise an `Authorization` header takes precedence over the NextAuth cookie. Bearer PATs use `validatePAT`; other Bearer tokens enter JWT validation.
3. Service authentication requires both `X-Service-Name` and `X-Service-Key`, a shared-secret HS256 token with service issuer claims, and a valid user subject. The configured service is `climate-advisor` (`CC_SERVICE_API_KEY`). Headers alone do not authenticate.
4. Without service credentials, JWTs require `OAUTH_ENABLED` and an RS256 OAuth access token, valid audience and scope (`read` for GET/HEAD, `write` for mutations, or the route's `oauthScope` override).
5. Only when no `Authorization` header exists does it use `Auth.getServerSession()`.

Invalid supplied credentials fail rather than falling back to cookies. The resolved `session` (possibly null) is passed to the handler. Handlers must still enforce authentication and resource permissions; the wrapper does not automatically require a session.

## Request Proxy (app/src/proxy.ts)

The Next.js request proxy handles:
- **CORS** for `/api/*` and `/.well-known` routes, except configured excluded API paths
- **i18n** language detection, redirects and cookie
- **Page protection** via `withAuth`: public and auth matchers pass through; invite/onboarding-token flows can use the signup sign-in page and still invoke `withAuth`

API resource authorization belongs in handlers and permission services.

## Permission Hook

```tsx
import { useUserPermissions } from "@/hooks/useUserPermissions";

// Pass the resource context; the hook returns access and role data.
const { hasAccess, userRole, isLoading } = useUserPermissions({ cityId });
```

The hook does not return a `hasPermission` function. There is no `useAdminGuard` hook in the current source. Enforce admin access on the server using the session role; client UI checks do not replace server authorization.

## Roles

```typescript
import { Roles } from "@/util/types";
// Roles.Admin, Roles.User
```

## Organization Frozen Check

`apiHandler` checks POST/PUT/PATCH/DELETE against an organization resolved from route params named `organization`, `project`, `city` or `inventory`. If that organization has `active === false`, it returns 403. Exceptions are OEF admins (`Roles.Admin`), paths containing `invites` or `invitations`, and inventory PATCH requests whose only body field is boolean `isPublic`.

This wrapper check depends on those route params; it does not resolve organization context from arbitrary request bodies or query parameters. Routes must enforce appropriate resource permissions and the frozen-organization policy for their own context.

## Native Input Catalog Access

Clima reads catalog rows (`NativeInputCatalog`) through `authorizeCatalogScope` in `app/src/backend/NativeInputCatalogCapabilityService.ts`. Access is by city and project (`PermissionService.checkAccess({ cityId, projectId })`) for rows tied to a city or inventory, and by project or organization permission for project- or organization-level rows; never by the row creator, and never through the public-inventory path: HIAP-MEED data must not be public or downloadable. See `docs/NativeInputCatalog.md`.
