---
inclusion: fileMatch
fileMatchPattern: 'app/src/app/api/**/*.ts'
---

<!-- Mirrors .cursor/rules/api-routes.mdc — keep both in sync. Description: API route handler patterns using apiHandler, Swagger JSDoc, and validation -->
# API Route Patterns

## Handler Template

Every API route MUST use `apiHandler` from `@/util/api`. This is the required pattern for new routes; it is not a claim that every existing route complies. It provides authentication resolution, rate limiting, organization frozen checks, DB initialization, and error handling.

The wrapper can pass a null session: protected handlers must reject unauthenticated requests and check resource permissions through the appropriate backend service. Authentication alone does not grant resource access. Public endpoints may intentionally accept a null session.

For dedicated authentication, use the optional second argument `{ authenticateRequest }` while retaining the standard lifecycle. `{ oauthScope }` overrides the OAuth scope requirement; the default is `read` for GET/HEAD and `write` for PUT/PATCH/POST/DELETE. See `app/src/util/api.ts` for authentication branches and frozen-check exceptions.

```typescript
import { NextResponse } from "next/server";
import { apiHandler } from "@/util/api";
import createHttpError from "http-errors";

export const GET = apiHandler(async (req, { session, params, searchParams }) => {
  if (!session) throw new createHttpError.Unauthorized("Unauthorized");

  const { inventory } = params;
  // ... business logic using services from @/backend/
  return NextResponse.json({ data: result });
});

export const POST = apiHandler(async (req, { session, params }) => {
  if (!session) throw new createHttpError.Unauthorized("Unauthorized");

  const body = await req.json();
  const validated = myZodSchema.parse(body);
  // ... create logic
  return NextResponse.json({ data: created }, { status: 201 });
});
```

## Handler Signature

```typescript
type NextHandler = (
  req: NextRequest,
  props: {
    params: Record<string, string>;     // Route params (already resolved)
    session: AppSession | null;          // NextAuth session or Bearer/PAT/OAuth
    searchParams: Record<string, string>; // Query string params
  },
) => Promise<NextResponse | Response>;
```

`apiHandler` awaits Next.js route params before invoking the callback. Query values are collected with `Object.fromEntries(new URL(req.url).searchParams.entries())` unless `props.searchParams` is supplied; repeated keys therefore retain only their last value. Use `req.nextUrl.searchParams.getAll()` when repeated query values are needed.

## Swagger JSDoc

Add `@swagger` comments above the import block for OpenAPI generation:

```typescript
/**
 * @swagger
 * /api/v1/inventory/{inventory}:
 *   get:
 *     operationId: getInventory
 *     summary: Get inventory details
 *     tags:
 *       - inventory
 *     parameters:
 *       - in: path
 *         name: inventory
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Success
 */
```

## Error Handling

Use `http-errors` for HTTP errors — they are automatically caught by `errorHandler`:

```typescript
import createHttpError from "http-errors";

// 404
throw new createHttpError.NotFound("Inventory not found");
// 400
throw new createHttpError.BadRequest("Invalid input");
// 403
throw new createHttpError.Forbidden("Access denied");
```

For validation, use Zod schemas from `@/util/validation.ts` — `ZodError` is auto-caught as 400.

## File Placement

```
app/src/app/api/v1/
├── route.ts                           # GET /api/v1
├── inventory/[inventory]/
│   ├── route.ts                       # GET/PATCH/DELETE /api/v1/inventory/:id
│   └── activity-value/route.ts        # Nested resources
├── city/[city]/route.ts
└── organizations/[organization]/route.ts
```

## Service Layer

Keep route handlers thin. Put business logic in `app/src/backend/`:

```typescript
import UserService from "@/backend/UserService";
import { InventoryService } from "@/backend/InventoryService";
```
