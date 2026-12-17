---
inclusion: fileMatch
fileMatchPattern: '{app/src/services/api.ts,app/src/features/**/*.ts,app/src/lib/store.ts}'
---

<!-- Mirrors .cursor/rules/rtk-query.mdc — keep both in sync. Description: Redux Toolkit Query patterns for API data fetching and state management -->
# RTK Query & Redux Patterns

## API Definition (src/services/api.ts)

The base API (`fetchBaseQuery` to `/api/v1/` and the `tagTypes` list) is in
`src/modules/shared/base-api.ts`. `src/services/api.ts` adds the endpoints to it:

```typescript
// src/modules/shared/base-api.ts
export const baseApi = createApi({
  reducerPath: "api",
  tagTypes: ["UserInfo", "InventoryProgress", "CityData", /* ... */],
  baseQuery: fetchBaseQuery({ baseUrl: "/api/v1/", credentials: "include" }),
  endpoints: () => ({}),
});

// src/services/api.ts
import { baseApi } from "@/modules/shared";

export const api = baseApi.injectEndpoints({
  endpoints: (builder) => ({
    // Query example
    getInventory: builder.query<InventoryResponse, string>({
      query: (inventoryId) => `inventory/${inventoryId}`,
      providesTags: (_result, _err, id) => [{ type: "InventoryValue", id }],
    }),
    // Mutation example
    updateInventory: builder.mutation<InventoryResponse, { id: string; body: UpdateBody }>({
      query: ({ id, body }) => ({ url: `inventory/${id}`, method: "PATCH", body }),
      invalidatesTags: (_result, _err, { id }) => [{ type: "InventoryValue", id }],
    }),
  }),
});
```

## Adding a New Endpoint

1. Add the endpoint inside `endpoints: (builder) => ({...})` in `src/services/api.ts`
2. Add appropriate `tagTypes` in `src/modules/shared/base-api.ts` if introducing a new cache domain
3. Use `providesTags` on queries and `invalidatesTags` on mutations for cache sync
4. Export the auto-generated hook: `export const { useGetInventoryQuery } = api;`

## Using in Components

```tsx
import { api } from "@/services/api";

function MyComponent({ inventoryId }: { inventoryId: string }) {
  const { data, isLoading, error } = api.useGetInventoryQuery(inventoryId);
  const [updateInventory] = api.useUpdateInventoryMutation();

  if (isLoading) return <Skeleton />;
  if (error) return <ErrorState />;
  return <div>{data?.inventoryName}</div>;
}
```

## Redux Slices (src/features/)

Small RTK slices for local UI state:

```typescript
import { createSlice, PayloadAction } from "@reduxjs/toolkit";

const citySlice = createSlice({
  name: "city",
  initialState: { selectedCity: null as string | null },
  reducers: {
    setCity: (state, action: PayloadAction<string>) => {
      state.selectedCity = action.payload;
    },
  },
});
```

## Store (src/lib/store.ts)

The store combines RTK Query reducers + slices. When adding new API definitions, register their `reducerPath` and `middleware`.

## Tag Types (existing)

`UserInfo`, `UserPermissions`, `InventoryProgress`, `UserInventories`, `SubSectorValue`, `InventoryValue`, `ActivityValue`, `UserData`, `FileData`, `CityData`, `ReportResults`, `EmissionsFactor`, `Organization`, `Project`, `Theme`, `DataSource`, `VersionHistory`, `HIAP`, `Module`, `PersonalAccessToken`, `OAuthClient`
