---
inclusion: fileMatch
fileMatchPattern: '{app/tests/**/*.jest.ts,app/tests/**/*.jest.tsx,app/e2e/**/*.spec.ts}'
---

<!-- Mirrors .cursor/rules/testing.mdc — keep both in sync. Description: Jest API testing and Playwright E2E testing patterns -->
# Testing Patterns

## Jest (Unit/API Tests)

Test files MUST be named `*.jest.ts` (or `*.jest.tsx` for JSX), not `*.test.ts`. Located in `app/tests/`.

### API Test Template

Adapt the placeholder route, required params, fixtures and expected response to the real endpoint.

```typescript
// Example under app/tests/api/; adapt the helper path to the test location.
import { beforeAll, afterAll, describe, it, expect } from "@jest/globals";
import { setupTests, teardownTests, mockRequest, expectStatusCode } from "../helpers";
import { db } from "@/models";
import { GET } from "@/app/api/v1/my-route/route";

describe("My Route", () => {
  beforeAll(async () => {
    setupTests();
    await db.initialize();
  });
  afterAll(async () => {
    teardownTests();
    if (db.sequelize) await db.sequelize.close();
  });

  describe("GET /api/v1/my-route", () => {
    it("should return data", async () => {
      const req = mockRequest();
      const res = await GET(req, { params: Promise.resolve({}) });
      await expectStatusCode(res, 200);
      const data = await res.json();
      expect(data).toBeDefined();
    });
  });
});
```

### Test Helpers (app/tests/helpers.ts)

- `setupTests()` — loads env, mocks `Auth.getServerSession` with test user
- `teardownTests()` — restores session spy
- `mockRequest(body?, searchParams?, headers?)` — creates mock `NextRequest`
- `mockRequestFormData(formData)` — for file uploads
- `expectStatusCode(response, code)` — async assertion with helpful error messages; always `await` it
- `testUserID`, `testCityID`, `testUserData` — test fixtures

### Running Tests

Run from `app/`:

```bash
npm run jest                    # All Jest tests
npm run jest -- --runTestsByPath tests/api/city.jest.ts  # Single test with ESM/test env setup
```

## Playwright (E2E Tests)

Located in `app/e2e/` with `.spec.ts` extension; configured in `app/playwright.config.ts`.
Run from `app/` with the configured test database available. Install browser dependencies
with `npx playwright install --with-deps`, then build with `npm run build`. The config
starts the production server (`npm run start`) or reuses an existing local server.
Global setup/teardown attempts to create and remove a test admin account, logging errors.

CNB `concept-note-*.spec.ts` tests are selected only when `NEXT_PUBLIC_FEATURE_FLAGS`
contains both `CONCEPT_NOTE_BUILDER` and `CA_SERVICE_INTEGRATION`.

```bash
npm run e2e:test               # Run E2E suite
npx playwright test e2e/csv-download.spec.ts   # Single test
```

## Important Notes

- Jest uses ESM with `ts-jest` — config in `app/jest.config.ts`
- `@/` paths work in Jest tests via `moduleNameMapper`
- DB-backed suites should initialize the DB in `beforeAll`, clean up their fixtures, and close their connection in `afterAll`; isolated unit tests can mock the DB instead
- `setupTests()` mocks the session for Jest suites that call it; it does not provision database fixtures or replace Playwright login setup
