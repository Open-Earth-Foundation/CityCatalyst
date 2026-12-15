---
inclusion: fileMatch
fileMatchPattern: 'app/src/components/**/*.tsx'
---

<!-- Mirrors .cursor/rules/chakra-ui-components.mdc — keep both in sync. Description: Chakra UI v3 component patterns, theming, and styling conventions -->
# Chakra UI v3 Component Patterns

## Theme System

The app uses `createSystem` from Chakra UI v3 with multi-theme support via `next-themes`:
- Themes: `blue_theme`, `light_brown_theme`, `dark_orange_theme`, `green_theme`, `light_blue_theme`, `violet_theme`
- Theme config: `app/src/lib/theme/recipes/app-theme.ts`
- Provider setup: `app/src/app/providers.tsx` (`blue_theme` is the default)
- Theme-aware semantic tokens use `conditions` keyed to `data-theme`. Other color tokens, including `interactive.primary` and `sentiment.*`, have fixed values.
- Paths below beginning with `src/` are relative to `app/`.

## Component Template

```tsx
"use client";

import { Box, Text, Heading } from "@chakra-ui/react";
import { useTranslation } from "@/i18n/client";

interface MyComponentProps {
  title: string;
  lng: string;
}

export function MyComponent({ title, lng }: MyComponentProps) {
  const { t } = useTranslation(lng, "namespace");

  return (
    <Box p={6} borderRadius="lg" bg="background.overlay">
      <Heading size="lg">{title}</Heading>
      <Text color="content.tertiary">{t("description")}</Text>
    </Box>
  );
}
```

## Color Tokens (use these, not raw color literals)

- Backgrounds: `background.default`, `background.overlay`, `background.neutral`
- Content: `content.primary`, `content.secondary`, `content.tertiary`, `content.link`
- Border: `border.neutral`, `border.overlay`
- Interactive: `interactive.primary`, `interactive.secondary`
- Sentiment: `sentiment.positiveDefault`, `sentiment.negativeDefault`, `sentiment.warningDefault`

Background, content, border, and `interactive.secondary` entries above are theme-aware semantic tokens; `interactive.primary` and sentiment entries are fixed color tokens.

## UI Primitives (src/components/ui/)

Use project wrappers where available; import layout and typography primitives (such as `Box` and `Text`) directly from Chakra:
- `@/components/ui/button` — Button with loading spinner
- `@/components/ui/dialog` — Modal dialogs
- `@/components/ui/field` — Form field with label/error
- `@/components/ui/data-table` — Chakra table wrapper with search, filtering, pagination, and optional row selection
- `@/components/ui/tooltip`, `toaster`, `checkbox`, `switch`, etc.

## File Organization

```
src/components/
├── ui/              # Design system primitives (Chakra wrappers)
├── Navigation/      # Navbar, sidebar, breadcrumbs
├── Tabs/            # Tab-based views (Activity, etc.)
├── Modals/          # Modal dialogs
├── Sections/        # Page sections
├── Skeletons/       # Loading skeletons
├── shared/          # Cross-feature shared components
├── steps/           # Multi-step wizard components
└── PublicDashboard/ # Public-facing dashboard
```

## Naming

- **PascalCase** for component names and folders when they're feature buckets
- **kebab-case** for utility component files (e.g. `form-input.tsx`, `activity-tab.tsx`)
- Use named exports for new shared components. Existing components include default exports (for example `ui/data-table.tsx`); follow the actual export when importing. Next.js route entry files use the framework-required default exports.
