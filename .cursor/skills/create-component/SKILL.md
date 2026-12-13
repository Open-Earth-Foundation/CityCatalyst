---
name: create-component
description: Create a new React component in CityCatalyst using Chakra UI v3, i18n, and project conventions. Use when the user asks to create, add, or build a new UI component, page section, or widget.
---

# Create Component

## Workflow

### Step 1: Determine Location

| Type | Path |
|------|------|
| Design primitive | `app/src/components/ui/` |
| Feature component | `app/src/components/<FeatureName>/` |
| Page section | `app/src/components/Sections/` |
| Modal/Dialog | `app/src/components/Modals/` |
| Shared/reusable | `app/src/components/shared/` |
| Page component | `app/src/app/[lng]/<route>/page.tsx` |

### Step 2: Create Component File

```tsx
"use client"; // Required here because useTranslation is a client hook

import { Box, Heading } from "@chakra-ui/react";
import { useTranslation } from "@/i18n/client";

interface MyComponentProps {
  lng: string;
  inventoryId: string;
}

export function MyComponent({ lng, inventoryId }: MyComponentProps) {
  const { t } = useTranslation(lng, "namespace");

  return (
    <Box p={6} borderRadius="lg" bg="background.overlay">
      <Heading size="lg">{t("title")}</Heading>
    </Box>
  );
}
```

### Step 3: Add Data Fetching (if needed)

This is a standalone alternative to the component above. The query accepts an inventory ID and unwraps the API response's `data` field (`app/src/services/api.ts`).

```tsx
"use client";

import { Box, Skeleton, Text } from "@chakra-ui/react";
import { useTranslation } from "@/i18n/client";
import { api } from "@/services/api";

interface MyComponentProps {
  lng: string;
  inventoryId: string;
}

export function MyComponent({ lng, inventoryId }: MyComponentProps) {
  const { t } = useTranslation(lng, "namespace");
  const { data, isLoading, error } = api.useGetInventoryQuery(inventoryId);

  if (isLoading) return <Skeleton height="200px" />;
  if (error) return <Text color="sentiment.negativeDefault">{t("error")}</Text>;

  return <Box>{data?.inventoryName}</Box>;
}
```

### Step 4: Add i18n Keys

Replace `"namespace"` with the actual namespace. Add keys used by the component to `app/src/i18n/locales/en/<namespace>.json`:

```json
{
  "title": "My Component Title",
  "description": "Component description",
  "error": "Unable to load the inventory"
}
```

The translation workflow (`.github/workflows/web-translate.yml`) creates or updates an `i18n` PR for missing translations after matching pushes to `develop` or manual dispatch. Review that PR; changing existing English copy does not automatically refresh existing translated strings.

### Step 5: Add Form (if needed)

```tsx
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import FormInput from "@/components/form-input";
```

Use `FormInput` with `id`, `register`, and a single `error` (for example `error={errors.name}`), plus a translated `label`; see `app/src/components/form-input.tsx`. Keep validation messages translated too.

## Conventions

- Use project color tokens (`background.overlay`, `content.primary`), never raw colors. Background/content semantic tokens are theme-aware; `sentiment.negativeDefault` is a fixed color token in `app/src/lib/theme/recipes/app-theme.ts`.
- Use **named exports** for new components. Next.js route entry files such as `page.tsx` require default exports; existing shared components may also have default exports, so follow their actual exports when importing.
- Props interface defined above the component
- Pass `lng` down for i18n — it comes from the `[lng]` route param. Current page params are promises: await them in server pages or unwrap with React `use` in client pages (see `app/src/app/[lng]/cities/onboarding/page.tsx`).
- Use project UI wrappers from `@/components/ui/` (button, dialog, field, etc.)
- Loading states: use `Skeleton` from Chakra
- Error states: show user-friendly translated messages
- All user-facing text must use `t()` from i18next
