# CityCatalyst application performance on PR 3478

The latest production retest found a tradeoff against the previous PR head (`333330841`). Inventory and action controls appeared sooner on mobile, while desktop history and complete dashboard data under concurrent load took longer. [December retest, measurements and verification](./application-performance-retest.md)

## Earlier measurements at `333330841`

Dashboard and chat were remeasured against the pre-performance PR commit (`578aacd13`). The previous revision (`9818c3db2`) measured 4.508 s to the ordinary dashboard header, 1.051 s for the concurrent dashboard sequence and 394 ms to first chat input. Those runs occurred at a different time on shared hardware. The comparison below uses two production servers against the same fixtures. After one warm-up, the coordinator alternated which build ran first in each of five rounds, using a fresh Chromium context per navigation. The concurrent API test used five batches of four clients per build. Timings are local medians. Sector and artwork figures are from the earlier matched runs, with five warmed endpoint requests and three cold browser visits per condition.

| User action | Original | Revised | Change and check |
| --- | ---: | ---: | --- |
| Open the dashboard, 30 ms synthetic risk response | 3.21 s header, 4.52 s last widget | 2.72 s header, 4.03 s last widget | One consolidated request preloaded during document navigation. All three modules rendered. |
| Open the dashboard, 1,400 ms synthetic risk response | 5.53 s header, 6.29 s last widget | 2.50 s header, 3.77 s last widget | One consolidated request preloaded during document navigation. All three modules rendered. |
| Fetch four concurrent dashboard responses, API-only run | 382 ms | 498 ms | All three widgets returned. The original response omitted organization branding. |
| Fetch four concurrent dashboards including the required theme | 488 ms | 409 ms | Each client also obtained the organization theme. Both builds returned the same brand. |
| Navigate with chat closed | 58,467 B chat JS | 15,800 B chat JS | The Markdown renderer loads on the first conversation message after the greeting. |
| Open chat after accepting the disclaimer | 23.7 ms to input | 25.6 ms to input | The composer is available on the first click. Focus, Escape and the draft were checked. |
| Request the small stationary energy sector | 198 ms, 37,682 B | 41 ms, 3,895 B | Sum in PostgreSQL. Default detail response still includes 38 activities. |
| Request the heavy stationary energy sector | 2,794 ms, 20,667,147 B | 80 ms, 4,060 B | Same 21 inventory values, 22,800 activities. Both responses agree on totals, percentages, scopes and sources. |
| Finish onboarding on a throttled phone | 303,113 B transferred, artwork visible at 7.045 s | 100,394 B transferred, artwork visible at 2.132 s | Serve a resolution-matched WebP. Compared screenshots at the same size and pixel density. |

## Dashboard

The first implementation fetched the risk widget only after the browser had received and rendered the overview. The signed-in dashboard now uses one consolidated request. On an authenticated document navigation the response advertises a credentialed fetch preload for the exact RTK Query URL. The authorization checks still run on the API request. The preload is scoped to the private city dashboard document. Browser traces showed one successful core response per visit. SPA transitions continue to use the consolidated API without a document preload.

The layout keeps the page mounted while refreshing organization branding. A dashboard with a known city can show the header while number-format preferences load. The widget code downloads while the data request is in flight. A separate rendering boundary lets the city header appear before the charts. A sufficiently long risk-service wait can still hold up the consolidated data, particularly on an in-app navigation. The slow fixture measures a fresh navigation with a 1,400 ms upstream delay.

| Widget first visible | Original, 30 ms | Revised, 30 ms | Original, 1,400 ms | Revised, 1,400 ms |
| --- | ---: | ---: | ---: | ---: |
| Inventory control | 3.21 s | 3.41 s | 5.53 s | 3.31 s |
| Actions control | 3.21 s | 3.41 s | 5.53 s | 3.31 s |
| Risk result | 3.21 s | 3.41 s | 5.53 s | 3.31 s |

| Slow-fixture timing | Original | Revised |
| --- | ---: | ---: |
| City scope query span | 17 ms | 12 ms |
| Inventories and population query span | 13 ms | 18 ms |
| GHGI query span | 23 ms | 33 ms |
| HIAP query span | 99 ms | 81 ms |
| Historical totals query start after overview request | 1,537 ms | 89 ms |
| City/project query start after overview request | 1,556 ms | 72 ms |
| Overview completed on server | 1,573 ms | 1,597 ms |

With a 30 ms upstream, the browser started the consolidated request 1,800 → 103 ms after navigation, and the inventory and action controls appeared at 3.21 → 3.41 s. The normal visit issued 34 → 18 SQL statements across the dashboard, duplicate inventory-results request and branding fallback. The core request used 23 → 18. Summed client-observed SQL durations across those related requests were 649 → 538 ms in the normal case and 492 → 257 ms in the slow case. These durations include overlapping driver waits.

With only API clients active, ten alternating four-client batches (40 requests per build) measured 382 → 498 ms per completed request. In the interleaved browser workload the same API test measured 395 → 566 ms. Both compare the complete three-widget response for the same signed-in member and the same 30 ms risk fixture. The original core response omitted organization branding. A separate ten-batch run required each client to obtain the organization theme as well, fetching the existing fallback only when needed. That complete data sequence measured 488 → 409 ms. The standalone endpoint still costs 116 ms more per request in the API-only run, and the first healthy controls appeared 199 ms later with the fast risk fixture. To isolate the remaining server delay, record pool-acquisition time separately from PostgreSQL execution while issuing four parallel requests. Keep the CCRA permission check and branding fields present in both variants, then vary only when the historical sum begins.

The member saw all healthy widget data. Unauthenticated requests returned 401. An unrelated account and an expired module returned 403 on the standalone CCRA endpoint and null CCRA in the consolidated response, and the theme and logo matched the organization endpoint. An empty city rendered its header and empty state. These single-case functional controls were excluded from timing medians. Forecast and boundary services were unavailable locally. Last-widget timing includes settlement of the visible GHGI requests and the fixture-backed risk and action content.

## Sector results

The GHGI scope table uses per-source totals by scope, gross emissions, percentages and omitted rows. Expanding a source loads its details through the source endpoint. The default sector endpoint still returns activity records, including their metadata, and MEED keeps using it. The GHGI activity-table feature is disabled in the existing UI. We exercised its available source drawer in Chromium and checked the full activity contract at the HTTP boundary. The GHGI report opts into a summary and retains it when switching back to a visited tab.

| Direct stationary energy request | Small baseline | Small after | Heavy baseline | Heavy after |
| --- | ---: | ---: | ---: | ---: |
| Inventory values / activities in database | 21 / 38 | 21 / 38 | 21 / 22,800 | 21 / 22,800 |
| SQL statements per handler | 6 | 3 | 6 | 3 |
| Sum of Sequelize statement timings | 177 ms | 23 ms | 1,155 ms | 65 ms |
| Handler through response body | 198 ms | 41 ms | 2,794 ms | 80 ms |

In the sector benchmark the small stationary energy table appeared 1.790 → 1.784 s after the results-tab click, effectively unchanged. Reopening the tab improved from 696 to 117 ms. The heavy table appeared in 4.472 → 1.247 s, and reopening took 3.878 s → 189 ms. On the heavy fixture, switching to transportation took 4.467 s → 288 ms. Across the stationary, transportation, waste and return sequence there were five sector GET responses and five redirects at baseline, compared with four GET responses and zero sector redirects after. The source drawer opened on every run.

The heavy baseline spent about 1.6 s outside measured SQL calls. It constructed activity models, summed their emissions repeatedly and serialized over 20 MB of JSON. The summary groups activity emissions in PostgreSQL and transfers one result per inventory value into the service. Detailed requests still compute each value's activity total once. The locally served sector JSON was uncompressed in Chromium, so encoded and decoded body bytes were equal.

Normalized comparison across stationary energy, transportation, waste and other scope 3 matched on both fixtures. The checks cover values without activities, null activity emissions, omitted rows, negative emissions, source priority, scopes, gross totals, percentages, and integers exceeding JavaScript's safe range and PostgreSQL's signed bigint range when summed. Rows with unspecified order can appear in a different sequence. Equal activity timestamps previously allowed summary and detail to choose different sources for 4 of 10 deliberately tied inventory values. Using activity ID as the secondary sort key reduced the discrepancy to 0 of 10.

## Chat

Opening a blank composer previously waited for the conversation bundle and its Suspense boundary. The revised launcher includes the input, suggestions and localized greeting. The first conversation message after the greeting triggers the deferred Markdown parser. The message list can render that content without suspending the input. A regression covers bold Markdown and GFM strikethrough with synthetic messages.

Before interaction the chat-related chunks used 58,467 → 15,800 encoded bytes, 16.10 → 3.39 ms of V8 background parsing and 22.16 → 4.79 ms of inclusive script evaluation. Across all initial page JavaScript, encoded bytes were 678,637 → 635,904. First click to an editable input took 23.7 → 25.6 ms, and reopening took 24.7 → 16.6 ms. The previous revision measured 394 ms on first open. The composer required no extra chat chunk at first open. Tests covered the disclaimer, keyboard focus, retained draft and contextual suggestions without sending a model request.

Original chat startup chunks were `2io4x0oi29-tr.js` (13,444 B), `038aml59fc8wg.js` (715 B), `41ui_84c93k8w.js` (44,308 B).

Revised chat startup chunks were `3lkewu8um4zt_.js` (249 B), `038aml59fc8wg.js` (715 B), `2219mm625yrp9.js` (14,836 B).

The final auth control had no launcher and downloaded zero chat startup chunks. Its full page downloaded 45 script chunks (584,763 encoded bytes).

The final public control had no launcher and downloaded zero chat startup chunks. Its full page downloaded 55 script chunks (902,645 encoded bytes).

## Onboarding artwork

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
- The HIAP ranking read rewrote unchanged rows on every visit, which could contend with other dashboard readers. The repair now performs a single conditional PostgreSQL update for missing translations of selected actions. A consistent ranking keeps its row versions. To reproduce, open a populated dashboard twice and compare `xmin` on its ranked actions. Then clear one translated selection and repeat. Only that translation should change.
- The organization and inventory access checks could repeat owner lookups after the inventory query had already joined the signed-in city member. The member check now returns from that join, with the existing organization and project owner checks for other accounts. The consolidated CCRA check reuses the inventory and organization context already read from PostgreSQL.
- The login waterfall included a 27,957-byte module catalogue and three unauthorized account or organization requests from navigation that signed-out users could not open. Guarding those queries and the closed organization drawer reduced these four requests to zero. The login form still rendered and signed-in navigation continued loading its data.
- An intermediate build timed out during a dashboard navigation after 25 s. Its process also stopped answering static asset requests. Three live stack samples mapped the render loop to the closed frozen-account warning calling `useTranslation` during server rendering. The global organization provider now mounts this warning once it knows the organization is frozen, or while an existing warning is open. Active organizations skip that render. In five additional cold document navigations per build, all ten reached DOMContentLoaded. The median was 0.23 → 0.30 s. The frozen-account warning opened, dismissed and reopened in the frozen-organization control. The separate Next.js prerender warning about `Math.random()` also appeared on the original build.

## Verification

Verified on a production build with the repository’s PostgreSQL and Chromium fixtures. The dashboard controls covered an empty city, a failing risk upstream, denied inventory access, expired module access and organization branding. The sector controls checked the summary and full HTTP responses plus the source drawer. The onboarding control verified the mobile and desktop assets.

Eleven focused Jest suites passed 146 tests, with 4 existing skips. Chromium passed six UI cases and the authentication setup, including keyboard focus after accepting the disclaimer. ESLint found one existing set-state-in-effect error at the organization provider’s localStorage hydration. The original file produces the same diagnostic. Next.js completed compilation, type checking and prerendering. Its dependency advisory caused the first build invocation to exit after prerendering. A repeat with the same locked versions succeeded.
