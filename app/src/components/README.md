# Shared component sources

This directory contains CityCatalyst React components built with Chakra UI v3.
The reusable typography and button sources are in `package/Texts/` and
`package/Button/`; their public source entry point is `index.ts`.

## Package status

This README previously described publishing `@oef/components`. This checkout has
no `package.json` in this directory, so it does not define a standalone npm
package, peer dependencies, or package build/clean/publish scripts. Do not run
`npm pack`, `npm version`, or `npm publish` here expecting a configured component
package. The `build` script in `app/package.json` builds the Next.js application.
Published npm contents and availability have not been verified.

`tsconfig.json` includes `index.ts` and `package/**/*.ts(x)` and configures JS and
declaration output in `dist/`. `tsconfig.build.json` also exists, but its explicit
`Texts/` include paths refer to a directory absent from this checkout; the entry
point currently imports the actual sources from `package/`. These configuration
files alone do not provide the former npm packaging workflow.

## Exports from `index.ts`

| Group | Components |
| --- | --- |
| Display | `DisplaySmall`, `DisplayMedium`, `DisplayLarge` |
| Headline | `HeadlineSmall`, `HeadlineMedium`, `HeadlineLarge` |
| Title | `TitleSmall`, `TitleMedium`, `TitleLarge` |
| Body | `BodySmall`, `BodyMedium`, `BodyLarge`, `BodyXLarge` |
| Label | `LabelSmall`, `LabelMedium`, `LabelLarge` |
| Button text | `ButtonSmall`, `ButtonMedium` |
| Other | `Overline`, `CCTerraButton` |

The entry point also exports the types `TFunction`, `TextProps`, and
`HeadingProps`. `BlueSubtitle`, `Caption`, and `ButtonLarge` exist as source
components but are not exported by this entry point. The former
`GHGIDashboard`, `HIAPDashboard`, and `CCRADashboard` exports are absent, as is
this directory's former `Modules/` path.

## Usage inside CityCatalyst

Use the source alias from within `app/`, under the application's providers:

```tsx
"use client";

import { BodyLarge, DisplayMedium } from "@/components";

export function Summary({ title, body }: { title: string; body: string }) {
  return (
    <>
      <DisplayMedium>{title}</DisplayMedium>
      <BodyLarge>{body}</BodyLarge>
    </>
  );
}
```

Pass translated text from the caller. Typography wrappers accept Chakra text or
heading props; use children for content as shown above.

Provider setup is in `app/src/app/providers.tsx`, with `ChakraProvider
value={appTheme}`. The system is defined in
`app/src/lib/theme/recipes/app-theme.ts`. Typography sources reference custom
names such as `body.lg`, `display.md`, and `content.tertiary`; a consumer must
supply matching theme tokens to reproduce their intended appearance. A default
Chakra system alone does not define CityCatalyst's custom tokens.

## Development and license

Edit the actual source files under `app/src/components/package/`. General UI
wrappers live in `app/src/components/ui/`; this source entry point does not
re-export the entire application component tree.

The repository license is GNU AGPL v3; see `LICENSE` at the repository root.
There is no separate package license manifest in this directory.
