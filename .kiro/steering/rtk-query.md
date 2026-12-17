---
inclusion: fileMatch
fileMatchPattern: '{app/src/services/api.ts,app/src/modules/shared/base-api.ts,app/src/features/**/*.ts,app/src/lib/store.ts}'
---

<!-- Mirrors .cursor/rules/rtk-query.mdc — keep both in sync. Description: Redux Toolkit Query patterns for API data fetching and state management -->
# RTK Query & Redux Patterns

## API Definition (app/src/services/api.ts)

The base API (`fetchBaseQuery` to `/api/v1/` and the `tagTypes` list) is in
`src/modules/shared/base-api.ts`. `src/services/api.ts` adds the endpoints to it:

```typescript
// src/modules/shared/base-api.ts
export const baseApi = createApi({
  reducerPath: "api",
  tagTypes: ["Inventory", "Inventories", "InventoryProgress", /* ... */],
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
      transformResponse: (response: { data: InventoryResponse }) => response.data,
      providesTags: ["Inventory"],
    }),
    // Mutation example
    updateInventory: builder.mutation<InventoryAttributes, InventoryUpdateQuery>({
      query: ({ inventoryId, data }) => ({
        url: `/inventory/${inventoryId}`, method: "PATCH", body: data,
      }),
      transformResponse: (response: { data: InventoryAttributes }) => response.data,
      invalidatesTags: ["Inventory", "Inventories", "InventoryProgress"],
    }),
  }),
});
```

Import the example types from `@/util/types` (`InventoryResponse`,
`InventoryUpdateQuery`) and `@/models/init-models` (`InventoryAttributes`).

## Adding a New Endpoint

1. Add the endpoint inside `endpoints: (builder) => ({...})` in `app/src/services/api.ts`
2. Add appropriate `tagTypes` in `app/src/modules/shared/base-api.ts` if introducing a new cache domain
3. Use `providesTags` on queries and `invalidatesTags` on mutations for cache sync
4. Match the route response shape; unwrap `{ data: ... }` with `transformResponse` where applicable (not all endpoints use this envelope).
5. Export the auto-generated hook: `export const { useGetInventoryQuery } = api;`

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

## Redux Slices (app/src/features/)

Slices hold selected city, inventory, and organization state. This is an illustrative new slice; the existing `citySlice` stores `CityAttributes` and exposes `set` and `clear` reducers:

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

## Store (app/src/lib/store.ts)

The store combines `api` and `openclimateAPI` reducers and middleware with application slices. It calls `setupListeners(store.dispatch)` to support focus/reconnect refetch options. When adding new API definitions, register their `reducerPath` and `middleware`.

## Tag Types

Use the `tagTypes` array in `app/src/modules/shared/base-api.ts` as the source of truth.
Names are case-sensitive. Current examples include `Inventory`, `Inventories`,
`InventoryValue`, `Hiap`, `Themes`, `Modules`, `Client`, `Webhook`, `MeedRanking`,
and `ConceptNoteRuns`. Names such as `HIAP`, `Theme`, `Module`, and `OAuthClient`
are not registered. Match query and mutation tags; use `{ type, id }` when
adding granular invalidation.
