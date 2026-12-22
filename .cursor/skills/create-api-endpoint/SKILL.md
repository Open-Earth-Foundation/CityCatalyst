---
name: create-api-endpoint
description: Create a new REST API endpoint in CityCatalyst. Use when the user asks to create, add, or implement a new API route, endpoint, or backend handler.
---

# Create API Endpoint

## Workflow

### Step 1: Create Route Handler

These snippets are templates: replace placeholders, define response types/results, and adapt permissions and fixtures before use.

Create the route file at `app/src/app/api/v1/<resource>/route.ts` (or nested path).

```typescript
/**
 * @swagger
 * /api/v1/<resource>:
 *   get:
 *     operationId: get<Resource>
 *     summary: <Description>
 *     tags:
 *       - <resource>
 *     responses:
 *       200:
 *         description: Success
 */
import { NextResponse } from "next/server";
import { apiHandler } from "@/util/api";
import createHttpError from "http-errors";

export const GET = apiHandler(async (req, { session, params, searchParams }) => {
  if (!session) throw new createHttpError.Unauthorized("Unauthorized");
  // Business logic here — delegate to src/backend/ services
  return NextResponse.json({ data: result });
});
```

`apiHandler` resolves authentication but can pass a null session; authentication alone does not grant resource access. Protected resource routes must call the appropriate method from `@/backend/permissions/PermissionService` before accessing data (for example, `canAccessCity(session, params.city)` for a scoped city read). For inventory writes, pass `{ allowPublicRead: false }` and apply the operation's required role/active-organization checks. Public routes may intentionally accept a null session.

The callback receives resolved `params` and `searchParams: Record<string, string>`. The exported handler receives promise-based route params. Repeated query keys retain only the last value; use `req.nextUrl.searchParams.getAll()` when needed.

### Step 2: Add and Apply Validation Schema (if POST/PUT/PATCH)

Add Zod schema to `app/src/util/validation.ts`:

```typescript
export const create<Resource>Request = z.object({
  name: z.string().min(1),
  // ... fields
});
export type Create<Resource>Request = z.infer<typeof create<Resource>Request>;
```

Import `z` from `zod` in the schema module if needed. Import the schema in the route and call `create<Resource>Request.parse(await req.json())`. Declaring a schema alone does not validate input. Validate path/query inputs where required too. The wrapper maps `ZodError` to HTTP 400.

### Step 3: Add Service Logic (if complex)

Create or extend a service in `app/src/backend/`:

```typescript
// app/src/backend/<Resource>Service.ts
import { db } from "@/models";

export class <Resource>Service {
  static async getById(id: string) {
    return db.models.<Resource>.findByPk(id);
  }
}
```

### Step 4: Add RTK Query Endpoint (if consumed by the frontend)

In `app/src/services/api.ts`, add inside `endpoints`:

```typescript
get<Resource>: builder.query<ResponseType, string>({
  query: (id) => `<resource>/${id}`,
  transformResponse: (response: { data: ResponseType }) => response.data,
  providesTags: (_r, _e, id) => [{ type: "<Resource>", id }],
}),
```

The base URL is `/api/v1/`. Match the actual response envelope; this example unwraps `{ data: ... }`. Add the tag type to the `tagTypes` array in `src/modules/shared/base-api.ts` if new, and matching `invalidatesTags` for mutations.

### Step 5: Add i18n Keys (if user-facing strings are introduced)

Add user-facing strings to `app/src/i18n/locales/en/<namespace>.json`.

### Step 6: Write Tests

Create `app/tests/api/<resource>.jest.ts`:

```typescript
import { afterAll, beforeAll, describe, it } from "@jest/globals";
import { setupTests, teardownTests, mockRequest, expectStatusCode } from "../helpers";
import { db } from "@/models";
import { GET } from "@/app/api/v1/<resource>/route";

describe("<Resource> API", () => {
  beforeAll(async () => {
    setupTests();
    await db.initialize();
  });
  afterAll(() => teardownTests());

  it("GET returns data", async () => {
    const req = mockRequest();
    const res = await GET(req, { params: Promise.resolve({}) });
    await expectStatusCode(res, 200);
  });
});
```

`setupTests()` mocks a signed-in session, not resource membership or data. Create and clean up the required fixtures; `teardownTests()` restores only the session spy. Add response assertions and unauthenticated, forbidden, invalid-input and missing-resource cases as applicable. `mockRequest()` defaults to GET at `/api/v1`; use a `NextRequest` with the actual method and URL for method/path-dependent wrapper checks, including frozen-organization behavior.

## Checklist

- [ ] Route handler uses `apiHandler` wrapper
- [ ] Swagger JSDoc added above imports
- [ ] Auth check (`if (!session)`) and operation-specific resource authorization for protected routes
- [ ] Validation with Zod for request bodies
- [ ] Business logic delegated to service layer
- [ ] Error handling uses `http-errors` (not raw try/catch)
- [ ] RTK Query endpoint matches response shape and uses proper tags (if needed)
- [ ] i18n keys for user-facing messages
- [ ] Jest test created with `*.jest.ts` naming
