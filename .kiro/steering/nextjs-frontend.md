---
inclusion: fileMatch
fileMatchPattern: '{app/src/app/**/*.{ts,tsx}}'
---

<!-- Mirrors .cursor/rules/nextjs-frontend.mdc — keep both in sync. Description: Next.js App Router patterns for pages, layouts, and client components -->
# Next.js App Router Patterns

## Page Structure

Paths below are relative to `app/`. Locale-prefixed UI pages live under `src/app/[lng]/`. For pages and layouts that receive route `params`, type them as a Promise; unwrap with React `use` in client components or `await` in async server components:

```tsx
// src/app/[lng]/cities/[cityId]/page.tsx
"use client";

import { use } from "react";
import { useTranslation } from "@/i18n/client";

export default function MyPage(props: { params: Promise<{ lng: string; cityId: string }> }) {
  const { lng, cityId } = use(props.params);
  const { t } = useTranslation(lng, "namespace");

  return <div>{t("page-title")}</div>;
}
```

## Layout Pattern

This is a server-component pattern; existing layouts may be client components when they need client hooks.

```tsx
// layout.tsx — server component wrapping child pages
export default async function Layout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ lng: string }>;
}) {
  const { lng } = await params;
  return <section>{children}</section>;
}
```

## Client vs Server Components

- Default is **server component** — add `"use client"` only when needed (hooks, browser APIs, event handlers)
- Keep server components for data fetching and layout
- Extract interactive parts into small client components

## Provider Stack (src/app/providers.tsx)

Providers wrap from outermost to innermost in this order: `ThemeProvider` → `ChakraProvider` → `Redux Provider` → `OrganizationContextProvider` → `SessionProvider`. See `app/src/app/providers.tsx`.

## Route Organization

```
src/app/
├── [lng]/                  # Locale-prefixed UI pages
│   ├── auth/               # Login, signup, password reset
│   ├── admin/              # Admin panel
│   ├── cities/[cityId]/    # City-specific pages (including GHGI onboarding)
│   ├── cities/onboarding/ # City onboarding flows
│   ├── organization/       # Org management
│   └── public/             # Public dashboards
├── api/v1/                 # REST API routes
└── docs/                   # Swagger UI
```

## Imports Order

1. React/Next.js (`react`, `next/...`)
2. External libraries (`@chakra-ui`, `zod`, etc.)
3. Internal modules (`@/components`, `@/hooks`, `@/util`, `@/services`)
4. Relative imports (`./`, `../`)
