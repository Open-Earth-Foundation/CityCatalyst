# CityCatalyst application performance on PR 3478

Local production measurements from November 30, 2026. Browser figures are medians of three cold Chromium contexts per condition. Direct sector timings are medians of five requests per fixture after warm-up. Each timing group had exclusive use of the benchmark runners. Durations include local server and browser scheduling.

| User action | Baseline | After | Change and check |
| --- | ---: | ---: | --- |
| Open the private dashboard, 30 ms risk fixture | 3.975 s header, 5.713 s last widget | 4.508 s header, 5.443 s last widget | Fetch climate risks separately. Inventory, action and risk content all rendered. |
| Open the same dashboard, 1,400 ms risk fixture | 6.371 s header, 7.978 s last widget | 4.826 s header, 7.124 s last widget | Inventory and action controls appear with the header. Both also worked when risks returned HTTP 503. |
| Request the small stationary energy sector | 198 ms, 37,682 B | 41 ms, 3,895 B | Sum in PostgreSQL. Default detail response still includes 38 activities. |
| Request the heavy stationary energy sector | 2,794 ms, 20,667,147 B | 80 ms, 4,060 B | Same 21 inventory values, 22,800 activities. Both responses agree on totals, percentages, scopes and sources. |
| Navigate with chat closed | 58,467 B chat JavaScript, 24.2 ms evaluation | 9,716 B, 3.4 ms evaluation | Defer the conversation UI. Excluded routes downloaded zero chat chunks in both builds. |
| Open chat for the first time after accepting the disclaimer | 54 ms to editable input | 394 ms | First click downloads 50,112 B. Reopen took 50 ms before and 45 ms after. Keyboard focus and the draft survived reopening. |
| Finish onboarding on a throttled phone | 303,113 B transferred, artwork visible at 7.045 s | 100,394 B transferred, artwork visible at 2.132 s | Serve a resolution-matched WebP. Compared screenshots at the same size and pixel density. |

## Dashboard

The consolidated API consumers still receive all three widgets. The signed-in dashboard opts into a response without CCRA and uses the existing authorized CCRA endpoint. The inventory and HIAP services reuse the city and locode obtained during authorization. City/project/organization data can load alongside inventories and population. Historical sums need inventory IDs and can start as soon as the inventory list is available.

| Stage in the 1,400 ms synthetic case | Baseline | After |
| --- | ---: | ---: |
| Initial authorization city query | 17 ms | 13 ms |
| Inventory and population query span | 8 ms | 37 ms |
| GHGI query span | 28 ms | 30 ms |
| HIAP query span | 63 ms | 82 ms |
| Historical total query start, relative to overview request | 1,482 ms | 295 ms |
| City/project query start, relative to overview request | 1,489 ms | 258 ms |
| Overview completed on server | 1,496 ms | 447 ms |
| Overview HTTP duration observed by browser | 1,755 ms | 473 ms |

The populated browser visit issued 34 → 24 SQL statements across the overview, risk widget, branding fallback and duplicate inventory results. Under the 30 ms fixture their summed PostgreSQL client durations were 554 → 516 ms. Under the slow fixture they were 439 → 638 ms. These sums include overlapping driver waits. The whole navigation had 17 → 16 application API responses excluding redirects, and 17 → 12 redirects.

The normal header took 533 ms longer and the risks appeared at 5.366 s, up from 3.975 s. With the slow fixture the risks appeared at 7.124 s, up from 6.371 s. In a separate warm test of four concurrent core dashboards per batch, the median time to receive all core data rose from 467 to 1,051 ms (three batches, 12 samples). The overview alone took 559 ms after the split. Core SQL statements rose from 23 to 24 per visit, and cumulative client query time across the 12 samples rose from 6.84 to 9.58 s. This test excludes the branding fallback and duplicate chart HTTP requests that the browser previously made.

The member saw all healthy widget data. No session returned 401, unrelated users and expired CCRA access returned 403, and the theme and logo matched the organization endpoint. An empty city rendered its header and empty state. These single-case functional controls were excluded from timing medians. Forecast and boundary services were unavailable locally. Last-widget timing includes settlement of the visible GHGI requests and the fixture-backed risk and action content.

## Sector results

The GHGI scope table uses per-source totals by scope, gross emissions, percentages and omitted rows. Expanding a source loads its details through the source endpoint. The default sector endpoint still returns activity records, including their metadata, and MEED keeps using it. The GHGI activity-table feature is disabled in the existing UI. We exercised its available source drawer in Chromium and checked the full activity contract at the HTTP boundary. The GHGI report opts into a summary and retains it when switching back to a visited tab.

| Direct stationary energy request | Small baseline | Small after | Heavy baseline | Heavy after |
| --- | ---: | ---: | ---: | ---: |
| Inventory values / activities in database | 21 / 38 | 21 / 38 | 21 / 22,800 | 21 / 22,800 |
| SQL statements per handler | 6 | 3 | 6 | 3 |
| Sum of Sequelize statement timings | 177 ms | 23 ms | 1,155 ms | 65 ms |
| Handler through response body | 198 ms | 41 ms | 2,794 ms | 80 ms |

On the final build the small stationary energy table appeared 1.790 → 1.784 s after the results-tab click, effectively unchanged. Reopening the tab improved from 696 to 117 ms. The heavy table appeared in 4.472 → 1.247 s, and reopening took 3.878 s → 189 ms. On the heavy fixture, switching to transportation took 4.467 s → 288 ms. Across the stationary, transportation, waste and return sequence there were five sector GET responses and five redirects at baseline, compared with four GET responses and zero sector redirects after. The source drawer opened on every run.

The heavy baseline spent about 1.6 s outside measured SQL calls. It constructed activity models, summed their emissions repeatedly and serialized over 20 MB of JSON. The summary groups activity emissions in PostgreSQL and transfers one result per inventory value into the service. Detailed requests still compute each value's activity total once. The locally served sector JSON was uncompressed in Chromium, so encoded and decoded body bytes were equal.

Normalized comparison across stationary energy, transportation, waste and other scope 3 matched on both fixtures. The checks cover values without activities, null activity emissions, omitted rows, negative emissions, source priority, scopes, gross totals, percentages, and integers exceeding JavaScript's safe range and PostgreSQL's signed bigint range when summed. Rows with unspecified order can appear in a different sequence. Equal activity timestamps previously allowed summary and detail to choose different sources for 4 of 10 deliberately tied inventory values. Using activity ID as the secondary sort key reduced the discrepancy to 0 of 10.

## Chat and artwork

Chat-related JavaScript actually fetched on the eligible route, in encoded body bytes for the two measured builds. Files common to the page independent of chat are excluded from this attribution.

| When | Chunks and encoded bytes |
| --- | --- |
| Baseline, before interaction | `2io4x0oi29-tr.js` 13,444 · `038aml59fc8wg.js` 715 · `41ui_84c93k8w.js` 44,308 |
| After, before interaction | `22a6c6k8sm5bt.js` 283 · `0-a26vdr7h9sn.js` 9,433 |
| After, on first open | `2-lsgm_f_jun4.js` 5,089 · `038aml59fc8wg.js` 715 · `41ui_84c93k8w.js` 44,308 |

The chat-related decoded JavaScript fell from 187,341 to 26,793 B. Background V8 parse time fell from 11.30 to 2.08 ms, and inclusive main-thread script evaluation fell from 24.22 to 3.42 ms. Opening the deferred UI incurred 11.71 ms of background parsing and 23.23 ms of evaluation. Across all initial JavaScript (including unrelated prefetch) the eligible page went from 51 chunks / 663,361 B to 52 / 629,432 B. Login went from 46 / 591,715 B to 46 / 591,860 B. Login and the public dashboard showed no launcher. First-use disclaimer acceptance, keyboard opening, Escape, focus return, a retained draft and contextual suggestions passed. The probe stopped at an editable input and recorded zero model requests. A separate unscored check immediately after restarting the production server took 1.11 s on first open, compared with the 394 ms median with the server warmed.

The source SVG measured 997,270 B on disk and 304,191 B with local gzip level 9. Chromium received 302,813 encoded bytes and reported 303,113 transfer bytes including overhead. Mobile requested the 2× WebP (100,094 B encoded, 100,394 B transferred). Desktop requested the 1× image (46,120 B encoded, 46,420 B transferred). The original SVG is retained as the source artwork.

| First visible filmstrip frame | Mobile baseline | Mobile after | Desktop baseline | Desktop after |
| --- | ---: | ---: | ---: | ---: |
| Heading | 1.426 s | 0.880 s | 1.250 s | 0.487 s |
| Illustration | 7.045 s | 2.132 s | 2.143 s | 0.640 s |

Mobile network completion moved from 5.610 to 3.270 s. A first recognizable frame can precede transfer completion. The artwork saved 202,719 mobile transfer bytes. The heading renders independently, so its earlier paint cannot be assigned to the artwork conversion alone. At matching viewport dimensions the screenshot pair below the navigation bar had mean absolute channel differences of 0.44/255 on mobile and 0.19/255 on desktop (maxima 7 and 4). Placement matched. The existing fixed-width paragraph and buttons clipped at 412 CSS pixels in both versions.

## Reproducing the measurements

Use the locked app dependencies, a migrated and seeded PostgreSQL database, and a local production build (`cd app && npm run build && npm start`). Warm the server, then use a fresh Chromium context for every scored navigation. Run each group sequentially. These timings come from shared local hardware, so use the paired payload and query counts when comparing across machines.

- **Dashboard.** Visit `/en/cities/{cityId}/dashboard/` as a signed-in member. The populated fixture has two inventories, 400 inventory values, enabled GHGI, HIAP and CCRA modules, and a successful mitigation ranking. Point `GLOBAL_API_URL` at a local stand-in returning one risk and an empty indicator list. Use identical responses after 30 ms, after 1,400 ms, and with HTTP 503. Measure navigation to the city name, inventory and action buttons, risk name and history rows. Include completion of the visible GHGI widget's nested queries in the last-widget measurement. Use an empty city in the same project as a control. Count database statements per request, including widget and branding fallbacks.
- **Sector results.** Open the inventory, select the results tab, wait for the stationary energy scope table, open a source, switch to transportation and waste, then return to stationary energy. Disable the HTTP cache and retain the same Redux store throughout each visit. Both stationary energy fixtures have 21 inventory values. Across the catalogue-backed fixture, skip activities for every ninth inventory value and give the rest two activities in the small fixture or 1,200 in the heavy one. Their stationary energy counts are 38 and 22,800. Each activity includes quantity, unit, a 400-character description and JSON metadata. Use some negative and null activity emissions, and flag III.1.3 and VI.1 as omitted. In the direct handler benchmark, warm the database, await the response body and take five samples. Database time is the sum of Sequelize statement timings, including the driver round trip. Compare parsed totals after removing only activity arrays. The default URL returns those arrays. The report requests `?view=summary` and fetches source details when opened.
- **Chat and artwork.** Use the signed-in city home as the eligible chat route and the signed-out login as the excluded control. Disable the browser cache and record script URLs, encoded body sizes, and V8 trace events before clicking. Measure the first accepted-disclaimer click to an editable input. Test the first-use disclaimer separately. On the completion route, supply a valid city and project. Use a 1440 × 900 desktop and the Playwright Pixel 7 profile with 4× CPU throttling, 120 ms latency and a 200,000-byte/s downlink for mobile. Record transfer size from Resource Timing and first visible heading and artwork from the Chromium filmstrip. Visibility times are bounded by the interval between captured frames.

## Other waits in the traces

- The GHGI widget and the standalone results endpoint computed the same top emissions. On the populated fixture their responses agreed on all six sectors and all 200 subsector entries. Reusing the authorized widget result removes the second HTTP request and seven SQL statements. Inventory-only reports continue to fetch the standalone endpoint.
- Organization prefetch selected a nonexistent timestamp column. The fallback request added four SQL statements and held back the header. The dashboard now reads the mapped timestamp and loads the theme with the organization.
- Many app requests received an HTTP 308 to add a trailing slash. The changed private dashboard, CCRA and sector queries now request the canonical URLs. To measure the remaining opportunity, start with a fresh browser profile, preserve the Network log, and count redirect/final-response pairs under `/api/v1/`. Apply the trailing slash before the query string on one read endpoint and repeat at 120 ms latency. Changing all client routes would also require checking upload, mutation and external URL handling.
- A successful HIAP ranking triggered a database UPDATE during a dashboard GET. `ActionService.getActions` calls `syncRankedActionSelectionsAcrossLanguages` to repair historical drift. To isolate its cost, seed a ranking with identical selections in two languages, record the row timestamps, then revisit the dashboard with SQL logging. Repeat with a disagreement across translations. Moving repair off the read path needs coverage for historical data and simultaneous selection edits.
- The login waterfall included a 27,957-byte module catalogue and three unauthorized account or organization requests from navigation that signed-out users could not open. Guarding those queries and the closed organization drawer reduced these four requests to zero. The login form still rendered and signed-in navigation continued loading its data.
- The normal dashboard still spent a median 1.46 s from overview response to visible header, versus 1.24 s at baseline. The user-info request had already completed in the median trace. Capture a Chromium Performance profile from the overview response to the first `hero-city-name` paint, then compare a header-only render on the same populated fixture to isolate work in the child widgets. The measured four-concurrent-request regression also warrants repeating the core API test under representative network latency and PostgreSQL pool settings.
- On first chat open the three deferred chunks had all arrived 97–111 ms after the click in the three traces. The input appeared 364–470 ms after the click. To isolate the remaining wait, instrument the popover-open callback, deferred import resolution and textarea ref callback on the same cold route. Compare the existing Suspense reveal with rendering the loaded component immediately upon import resolution, and repeat keyboard focus, Escape and draft-retention checks.

## Verification

The final production build completed compilation, TypeScript checks and prerendering. Next.js reported a dependency security advisory after prerender on the baseline and on one final invocation. Repeating the final build with the same locked versions exited successfully. Nine focused Jest suites passed all 155 assertions, and the Chromium responsive suite passed its five cases and authentication setup. After the source-attribution correction, the production build was used again for the sector medians, dashboard and access controls, chat and excluded routes, and mobile and desktop artwork checks.
