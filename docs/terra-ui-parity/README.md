# Terra UI ↔ CityCatalyst parity

Open [`index.html`](./index.html) in a browser. No build, no server — it's self-contained.

There's also a [hosted copy](https://claude.ai/code/artifact/3de11a51-9f25-4bf5-b73c-0e87849826f0) for anyone who'd rather not clone the repo. The original audit described it as access-controlled and shared with the Open Earth team (current access is unverified) — if it asks you to sign in and you're outside the team, use the local file instead. It's a point-in-time snapshot, so treat `index.html` in this repo as the source of truth.

## What this is

A structural comparison between the **CC Terra UI Guidelines** Figma library and the Chakra v3 theme in `app/src/lib/theme/`. It exists to answer three questions we couldn't answer before:

1. Which design tokens exist on both sides, and under what names?
2. Which are defined and never used — in either direction?
3. Where does the handoff actually break?

Scoped to the **CityCatalyst brand theme**. The five other `data-theme` palettes are per-organization white-labelling — a product feature, not a design-system concern.

## Scope and current verification

The findings and counts below describe the original hand-authored snapshot, not a fresh measurement of this checkout. The HTML is the source for that snapshot, not current implementation. Figma data, hosted access, and browser behavior were not independently rechecked in this documentation review.

Current source checks:

- The theme is `app/src/lib/theme/recipes/app-theme.ts`. `content.tertiary` still has a raw `#7A7B9A` token, but the semantic token resolves through the selected palette (`blue_theme` defaults to `#4B4C63`). Other palettes can differ.
- `body.lg` is defined; `body.large` is not. Seven literal `fontSize="body.large"` references remain in `app/src/components/Modals/`. Other original totals have not been comprehensively recounted. Actual invalid-token rendering depends on CSS and inheritance; browser-default rendering was not verified here.
- The current theme has no custom or commented `breakpoints` declaration and composes Chakra's `defaultConfig`.
- `radii.full` is currently `9999px`; the historical HTML table records the earlier `50%` value.
- `app/src/lib/theme/recipes/button.recipe.ts` contains `_disabled`; component-level disabled styles also exist. The original “nowhere” finding no longer describes the codebase.
- `caption` is consumed, for example by `app/src/app/[lng]/cities/[cityId]/MEED/components/MeedChartTip.tsx`. Original unused-token counts are historical.
- Five `semantic.*` values match `sentiment.*`; `semantic.info` matches blue-palette `content.link` instead. The warning mismatch still exists.

## What the original snapshot found

**The color vocabulary is already shared.** All 25 color tokens in Terra UI's `Colors` collection exist in the theme under corresponding names. This was the open risk and it came back clean — alignment here is bookkeeping, not a rewrite.

**Naming drift is causing live bugs.** 19 references across 17 files point at font-size tokens that don't exist, and most are Figma's style names typed verbatim: Figma says `Body/large`, the theme says `body.lg`, and `fontSize="body.large"` appears 6 times. Chakra silently drops an unresolvable token, so the text renders at browser default. No build error, no lint rule, nothing in review.

**`content.tertiary` reports the wrong value.** The token file defines it twice — a raw `#7A7B9A` and a semantic `#4B4C63`. Semantic wins, so `#4B4C63` renders, but the raw line is the one you find when you search, and it's annotated `// validated`. It's the most-used color in the product (377 refs). `#7A7B9A` is hardcoded ~80 times in `icons.tsx`.

**`semantic.*` is an undocumented shadow of `sentiment.*`.** Five of seven values match a `sentiment.*` token; `semantic.info` matches blue-palette `content.link`. The warning value disagrees: `semantic.warning` is `#C98300`, `sentiment.warningDefault` is `#F9A200`. Two warning colors depending on which name a developer reached for. 44 usages on the namespace design has never seen.

**Breakpoints were implemented, then commented out.** `app-theme.ts:694–702` holds a five-step scale whose boundaries match Terra UI's grid styles exactly — `600`, `905`, `1240`, `1440` — inside a block comment. Somebody did the handoff correctly and it was switched off without explanation.

**Terra UI ships duplicate token collections.** Spacing and radius each exist twice: a semantic set that maps 1:1 to the theme, and a numeric `Primitives` set that maps to nothing. One is legacy; nobody has said which.

**Part of the component library is Chakra v2.** Switch and Checkbox carry `colorScheme=blue|cyan|green|pink|purple|teal` — a prop that doesn't exist in v3. Alert uses `variant=left-accent|solid|subtle|top-accent` against a codebase with no Alert. Table uses `variant=Simple|Striped|Unstyled` against an in-house `data-table`. These look inherited from a Chakra v2 Figma kit rather than authored for Terra, and can't be handed off as specified.

**Design specifies disabled everywhere; code implements it nowhere.** Figma models `State=Disabled` across tabs, inputs, checkboxes and switches. Every recipe in the theme has 10 `_hover`, 6 `_active`, 5 `_loading` and zero `_disabled`.

## Unused in the original snapshot

Defined and never consumed: `brand.50/400/600/800/900`, `brandScheme.100/500`, `sectors.I–V`, `background.backgroundDisabled`, `caption`. In Figma: `Label/underline` ×3 has no implementation, and `4dp`/`8dp`/`12dp` are defined on both sides and used by neither.

`sectors.I–V` is worth a look — the colors *are* used, but charts import the `SectorColors` enum directly, so the Chakra token registration is redundant.

## Limits of the original extraction

Names and structure only, not values. The Figma REST search returns style names and descriptions but not resolved hex or font specs, so **a green row means the token exists on both sides, not that the hex agrees.** The original audit proposed a Desktop Bridge extraction to confirm values; that external tooling and its current capabilities were not verified here. Code values were transcribed from `app-theme.ts` for the original snapshot and may now differ from implementation.

The component section is a structural read of variant APIs sampled from the guidelines page, not a visual diff.

This page is hand-authored and does **not** track the codebase. It will go stale. That's the argument for what's below.

---

## Proposal for the dev team: make this live

The static page can't render real components — it compares Figma against a transcription. The version worth building is a guarded route inside the app that renders the **actual** React components against Figma-extracted specs, so parity is computed at runtime and can't silently drift.

The concern is shipping a dev-only surface to production. Five layers, strongest first:

**1. Exclude the route from production builds.** `app/next.config.mjs` currently sets no `pageExtensions`. A build-time exclusion mechanism remains to be implemented and verified against the App Router. Do not assume that `page.dev.tsx` naming or adding `dev.tsx` to `pageExtensions` alone proves exclusion; require a production-build check that the route is absent.

**2. Server-side feature flag → 404.** Add `DESIGN_PLAYGROUND` to `FeatureFlags` and adapt the pattern in `app/src/backend/agentic/ghgi/stationary-energy/page-guard.ts`: call `connection()` before checking runtime flags and return `notFound()` when disabled. Its existing flag checks are specific to stationary energy; do not copy them verbatim.

Use `hasServerFeatureFlag()`, not `hasFeatureFlag()`. The client variant checks `localStorage` first, and `app/src/util/feature-flags.ts` exposes `window.qaFlags.set()` globally — anyone can flip a client flag from the console.

**3. Admin check, server-side.** Note the existing admin guard in `app/src/app/[lng]/admin/layout.tsx` is `useSession()` inside a `"use client"` layout — a UI guard, not a boundary; children still reach the browser in the RSC payload. Use `getServerSession` in a server component and 404 non-admins.

**4. Nothing behind it.** Fixtures only — no RTK Query, no DB, no org or inventory context. Even fully exposed there's no data to leak.

**5. Request proxy + noindex + a CI test** asserting 404 when the flag is off. `app/src/proxy.ts` applies `withAuth` to protected page requests; API requests and explicit public/auth/invite paths take separate branches. Add a dedicated server guard: proxy authentication does not establish admin authorization.

These are proposed controls, not an implemented playground or verified production exclusion.

**What it would buy us**, beyond what the static page does: the 19 broken font-size references would have been caught the day they landed. A source-analysis check would need to compare token references against the merged theme and handle dynamic values and Chakra defaults, and it's the difference between a document that describes the drift and a tool that prevents it.
