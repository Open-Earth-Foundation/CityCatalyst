---
name: add-rtk-endpoint
description: Add a new RTK Query endpoint to CityCatalyst's API service. Use when the user asks to add data fetching, create a query hook, add a mutation, or connect frontend to a new API endpoint.
---

# Add RTK Query Endpoint

The main API uses `/api/v1/` with `credentials: "include"`. Widget routes below are illustrative; verify the actual route, request body, response envelope and DELETE response first.

## Workflow

### Step 1: Define Types

Add response/request types to `app/src/util/types.ts` (or import from models):

```typescript
export interface CreateWidgetRequest {
  name: string;
}

export interface WidgetResponse {
  widgetId: string;
  name: string;
  inventoryId: string;
}
```

### Step 2: Add Endpoint

In `app/src/services/api.ts`, inside the object returned by `endpoints: (builder) => { return {...}; }`.
Many routes return `{ data: ... }`; unwrap that envelope with `transformResponse` as below. Preserve it when callers need its metadata.

**Query (GET):**
```typescript
getWidget: builder.query<WidgetResponse, string>({
  query: (widgetId) => `widget/${widgetId}`,
  transformResponse: (response: { data: WidgetResponse }) => response.data,
  providesTags: (_result, _err, id) => [{ type: "Widget", id }],
}),

getWidgets: builder.query<WidgetResponse[], string>({
  query: (inventoryId) => `inventory/${inventoryId}/widgets`,
  transformResponse: (response: { data: WidgetResponse[] }) => response.data,
  providesTags: (result) =>
    result
      ? [...result.map(({ widgetId }) => ({ type: "Widget" as const, id: widgetId })), "Widget"]
      : ["Widget"],
}),
```

**Mutation (POST/PATCH/DELETE):**
```typescript
createWidget: builder.mutation<WidgetResponse, { inventoryId: string; body: CreateWidgetRequest }>({
  query: ({ inventoryId, body }) => ({
    url: `inventory/${inventoryId}/widgets`,
    method: "POST",
    body,
  }),
  transformResponse: (response: { data: WidgetResponse }) => response.data,
  invalidatesTags: ["Widget"],
}),

deleteWidget: builder.mutation<void, string>({
  query: (widgetId) => ({
    url: `widget/${widgetId}`,
    method: "DELETE",
  }),
  // Refresh list queries too, including a list emptied by this deletion.
  invalidatesTags: ["Widget"],
}),
```

### Step 3: Add Tag Type (if new)

Add to the `tagTypes` array in `src/modules/shared/base-api.ts`:

```typescript
tagTypes: [
  // ... existing tags
  "Widget",
],
```

### Step 4: Use in Component

```tsx
"use client";

import { api } from "@/services/api";
import { Button, Skeleton } from "@chakra-ui/react";
// Import your feature-specific WidgetCard component.

function WidgetList({ inventoryId }: { inventoryId: string }) {
  const { data, isLoading, error } = api.useGetWidgetsQuery(inventoryId);
  const [createWidget, { isLoading: isCreating, error: createError }] = api.useCreateWidgetMutation();

  const handleCreate = async () => {
    // The trigger resolves with { data } or { error }; render createError below.
    // Use .unwrap() with try/catch for imperative success/error handling.
    await createWidget({ inventoryId, body: { name: "New Widget" } });
    // Cache auto-invalidates via tags — no manual refetch needed
  };

  if (isLoading) return <Skeleton />;
  if (error) return <p role="alert">Unable to load widgets.</p>;
  return (
    <>
      {data?.map((w) => <WidgetCard key={w.widgetId} widget={w} />)}
      {createError && <p role="alert">Unable to create widget.</p>}
      <Button onClick={handleCreate} loading={isCreating}>Add</Button>
    </>
  );
}
```

## Tag Strategy

- **`providesTags`** on queries: declare what cache entries this query provides
- **`invalidatesTags`** on mutations: declare which cache entries to invalidate after mutation
- Use `{ type: "Tag", id: specificId }` for granular invalidation
- Use `"Tag"` (string only) to invalidate ALL entries of that type

## Existing Tag Types

Read the current `tagTypes` array in `app/src/modules/shared/base-api.ts`; names are case-sensitive. Examples include `Inventory`, `InventoryValue`, `Hiap`, `Themes`, `Modules`, `Client`, and `ConceptNoteRuns`. Reuse the appropriate domain rather than guessing a singular/plural name.

## Verify the Integration

- Confirm response types and `transformResponse` match the route implementation.
- Check that mutations invalidate affected detail and list queries; targeted ID invalidation only refreshes queries providing that ID.
- Generated hooks can be used through `api.useGetWidgetsQuery` and `api.useCreateWidgetMutation`. Named hook exports are optional for this usage.
- The existing `api` reducer and middleware are registered in `app/src/lib/store.ts`; adding an endpoint to this API needs no new store registration.
- Check loading, failure, and post-mutation refresh behavior in the consuming feature.
