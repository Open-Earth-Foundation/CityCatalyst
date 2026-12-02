# Production retest of PR 3478

This comparison starts at the previous PR head, `333330841`. Both sides use a production Next.js build and identical disposable fixtures on the same host. Values are local medians. The [earlier measurements](./application-performance.md) cover the change from the original application at `578aacd13`.

## Assessment

**The revision trades waiting time between user actions. The measurements do not establish an overall performance improvement.** Compare from navigation through the user's intended action, and include the cost when several users perform it at once.

- **Dashboard.** Users could reach inventory and actions sooner on the throttled phone and during slow in-app navigation. On cold desktop visits, readiness through the history control took 450 ms longer. Fetching the complete page data took 103 ms longer per user at four concurrent users and 135 ms longer at eight.
- **Sector results.** For the small inventory the first row appeared 394 ms sooner after clicking Results, but 127 ms later when timed from navigation. For the heavy inventory the navigation-to-row median moved by just 34 ms, with substantial variation after clicking.
- **Chat and onboarding.** Both PR heads downloaded the same chat code before opening and the same mobile WebP artwork. Three visits per build give limited evidence about small timing differences. The original SVG comparison measures an earlier change.

Keep the performance work in draft while the history and concurrent page-data regressions remain.

## Final build, including the WebKit correction

| Action | Measured milestone | Previous PR head → final build | Runs per build |
| --- | --- | --- | --- |
| Chromium, 30 ms risk | City header | 2.19 s → 2.08 s | 15 |
| Chromium, 30 ms risk | Both enabled controls | 2.91 s → 2.86 s | 15 |
| Chromium, 30 ms risk | Three widgets ready | 3.09 s → 3.05 s | 15 |
| Chromium, 30 ms risk | Widgets and history control | 3.43 s → 3.88 s | 15 |
| WebKit with native cache | City header | 2.98 s → 2.35 s | 3 |
| WebKit with native cache | Three widgets ready | 4.04 s → 3.34 s | 3 |
| Four native HTTP clients | Complete branded response body | 200 ms → 194 ms | 15 batches of 4 |
| Heavy stationary energy | Real click to first laid-out data row | 802 ms → 740 ms | 15 |
| Small stationary energy | Real click to first laid-out data row | 882 ms → 488 ms | 15 |
| Eligible city home | First contentful paint with chat closed | 224 ms → 216 ms | 3 |
| Excluded login | First contentful paint with chat closed | 208 ms → 260 ms | 3 |
| Excluded public dashboard | First contentful paint with chat closed | 300 ms → 236 ms | 3 |
| City home chat | Open to editable input | 26.7 ms → 29.4 ms | 3 |
| City home chat | Reopen with retained draft | 15.0 ms → 15.9 ms | 3 |
| Mobile onboarding | Responsive artwork transfer | 100,394 B → 100,394 B | 3 |

WebKit issued the same credentialed fetch twice with both resource interception and native caching. On the intermediate build it fetched both the overview and the risk twice. Omitting its Link hints produced one HTTP 200 for each resource on all three final WebKit visits. Chromium and Firefox retained both hints and fetched each resource once. Chromium and Firefox reported zero unused dashboard preload warnings.

On the final eligible route, startup JavaScript totaled 635,904 B → 636,294 B and included 15,800 B → 15,800 B across the three chat chunks. Focus arrived in 59.70 ms → 61.00 ms. The chunk-attributed median V8 background parse was 3.09 ms → 2.46 ms and inclusive evaluation was 4.22 ms → 4.21 ms. On both excluded routes the browser fetched zero chat chunks.

On mobile, both revisions already used WebP. The heading appeared at 741 ms → 740 ms and the artwork at 1,935 ms → 2,110 ms across three cold visits per build.

On desktop, both revisions already used WebP. The heading appeared at 243 ms → 222 ms and the artwork at 375 ms → 316 ms across three cold visits per build.

The final production rebuild also repeated both populated sector fixtures with their source drawers, two chat exclusions, first-open focus, reopen and both onboarding viewports. The following tables document the broader matched run immediately before the WebKit-only proxy change. Each comparison uses its own same-session baseline.

## Signed-in city dashboard

On the final Chromium build, the middle half of the 15 cold visits took 2.68–3.00 s → 2.62–3.02 s for the two controls and 3.17–3.52 s → 3.52–4.01 s for the widgets plus history. Deferring the report shortens the initial JavaScript download through the controls from 932,233 to 662,548 encoded bytes. The fast desktop controls have overlapping distributions. History is slower in both matched series. The next controlled comparison is to start loading just the history control as soon as the overview is available and record both milestones under the same mobile CPU limit.

The page requests the authorized overview and the latest climate risk together. Full-document navigations can start both from credentialed Link preloads. Other API consumers still receive all three widgets from the default consolidated endpoint. The city, scope and branding lookup now shares one query. A five-second timeout bounds a nonresponding risk service. The city header renders independently while the widget code loads.

| Visit | Runs per build | City header | Both enabled controls | Three widgets ready | With history year control |
| --- | --- | --- | --- | --- | --- |
| Cold desktop, 30 ms risk | 15 / 15 | 2.50 s → 2.52 s | 3.44 s → 3.25 s | 3.69 s → 3.42 s | 3.95 s → 4.12 s |
| Cold desktop, 1,400 ms risk | 5 / 5 | 2.30 s → 2.25 s | 2.88 s → 2.90 s | 3.08 s → 3.09 s | 3.44 s → 3.51 s |
| In-app navigation, 1,400 ms risk | 3 / 3 | 2.09 s → 1.00 s | 2.77 s → 1.41 s | 2.92 s → 2.04 s | 3.28 s → 2.44 s |
| Return to a primed dashboard, 30 ms risk | 7 / 7 | 0.09 s → 0.23 s | 0.09 s → 0.23 s | 0.32 s → 0.40 s | 0.36 s → 0.48 s |
| Cold throttled phone, 30 ms risk | 3 / 3 | 9.74 s → 9.43 s | 14.19 s → 12.52 s | 16.63 s → 14.68 s | 16.81 s → 14.78 s |

With the 30 ms fixture, opening a history year and scrolling to the sector breakdown took 4.48 s → 4.67 s from navigation (three visits per build). This includes settlement of stationary energy, other scope 3 and the forecast request.
With the 1,400 ms fixture, opening a history year and scrolling to the sector breakdown took 3.93 s → 4.49 s from navigation (three visits per build). This includes settlement of stationary energy, other scope 3 and the forecast request.

The standalone forecast service had no growth-rate fixture. A second browser control supplied a synthetic forecast to check that scrolling rendered the chart and its 2030 tick. The baseline requested it before scrolling. The revised dashboard fetched it once on approach. The actual history year expanded into populated rows, and the inventory and action buttons navigated to their modules.

The middle half of the 15 fast desktop visits spanned 3.18–3.89 s before and 3.01–3.68 s after for the controls. Counts across the overview and separate risk call moved from 18 to 17 SQL statements.

The quick return primed the controls and risk card and immediately navigated away. In a separate three-pair control with two seconds of settling time, the return controls measured 58 → 56 ms and all three widgets measured 233 → 263 ms. Neither return issued another dashboard API request. In a single Pixel 7 diagnostic, script execution was 6.87 → 6.98 s and total browser task time was 14.10 → 14.03 s through widget readiness.

## Concurrent dashboard API traffic

Each condition ran 15 paired batches after warm-up. The API-only workload calls the complete, branded three-widget endpoint on both builds. The page workload also requires all three widgets and branding, using parallel overview and risk requests in the revision. Pool settings were identical.

| Clients | Complete endpoint per user | Last user in batch | Summed pool wait | Summed PG driver time | Complete page data per user |
| --- | --- | --- | --- | --- | --- |
| 1 | 116 ms → 101 ms | 116 ms → 101 ms | 2 ms → 1 ms | 100 ms → 73 ms | 105 ms → 141 ms |
| 4 | 213 ms → 254 ms | 222 ms → 278 ms | 116 ms → 85 ms | 125 ms → 118 ms | 220 ms → 323 ms |
| 8 | 448 ms → 385 ms | 466 ms → 390 ms | 451 ms → 243 ms | 142 ms → 117 ms | 516 ms → 651 ms |

The two-request page workload got slower at every tested concurrency. At four clients its median pool wait fell from 127 to 92 ms despite a 103 ms increase in response time. In the independent four-client Node HTTP test the complete single-endpoint body took 200 → 194 ms (time to first byte 199 → 194 ms). The four-client single-endpoint result changes direction with the HTTP harness. To isolate the page regression, compare one versus two authenticated requests with identical response bytes and fixed database work, and time middleware, handler, headers and body separately.

An early unpaced run hit HTTP 429 at eight clients. All scored batches below the application rate limit completed successfully. Pauses between batches are excluded from elapsed time. The query profiler records pool acquisition separately from PostgreSQL driver work.

| Single-user database stage | Prior start / span | Revised start / span |
| --- | --- | --- |
| City authorization | 26 / 5 ms | 24 / 4 ms |
| City, project and branding | 32 / 22 ms | 24 / 4 ms |
| Inventories + population | 31 / 4 ms | 33 / 4 ms |
| Historical totals | 40 / 12 ms | 40 / 8 ms |
| GHGI PostgreSQL queries | 44 / 16 ms | 41 / 12 ms |
| HIAP PostgreSQL queries | 44 / 36 ms | 42 / 35 ms |
| CCRA module access | 61 / 5 ms | 52 / 4 ms |

Each cell gives the median start relative to handler entry and the median first-to-last query span. Stages overlap. The scoped city load supplies branding and city role checks in one statement.

## Sector results

The final first-row test captured the browser animation frame containing a laid-out stationary-energy table row after the actual Results click. Fifteen paired cold visits per inventory alternated builds. The revised server restarted before pair four. All samples are included. Each navigation opened the Results tab as soon as its control was actionable. The data-to-row interval starts after the later of the two required responses. It includes client scheduling, module loading and rendering.

| Fixture | Click to first row | Middle half of first-row times | Last data response after click | Data to row | Navigation to first row | JS after click |
| --- | --- | --- | --- | --- | --- | --- |
| Small | 882 ms → 488 ms | 822–947 ms → 430–856 ms | 664 ms → 204 ms | 224 ms → 269 ms | 4,083 ms → 4,210 ms | 20,514 B → 10,541 B |
| Heavy | 802 ms → 740 ms | 772–890 ms → 438–1,159 ms | 624 ms → 263 ms | 188 ms → 442 ms | 4,114 ms → 4,080 ms | 20,514 B → 10,541 B |

For the heavy fixture, the first three paired clicks measured 953 → 1,270 ms. The table above includes those pairs. To isolate the variable time after the data arrives, repeat with the same two summary responses already in the client cache and record module evaluation and React commits around the first table row.

The initial tab renders source, scope, gross totals and percentages. The detailed API and source drawer retain their contracts. The selected tab now starts both required queries immediately and reuses their cache entries. The inventory route prepares its default table views in idle time. A forecast only loads the chart when it has data to draw. The source drawer requests its canonical URL.

| Stationary energy | Values / activities | Click to table | Click to request start | JS downloaded after click | Summary HTTP | PG driver time | Click to drawer content |
| --- | --- | --- | --- | --- | --- | --- | --- |
| small | 21 / 38 | 1,130 ms → 574 ms | 411 ms → 12 ms | 20,514 B → 9,350 B | 105 ms → 50 ms | 38 ms → 20 ms | 378 ms → 369 ms |
| heavy | 21 / 22,800 | 1,144 ms → 1,096 ms | 385 ms → 21 ms | 20,514 B → 10,541 B | 94 ms → 146 ms | 65 ms → 102 ms | 355 ms → 344 ms |

Click-to-table and JavaScript figures use five interleaved cold browser visits for each inventory and build. The HTTP probe used five warmed requests of each shape. The drawer, cached return and remaining tabs used three cold contexts per fixture per build. The drawer kept its source information, the repeat stationary-energy tab reused its data and the two builds agreed on normalized table cells across sectors.

The small inventory returned 3,895 B in summary mode and 37,682 B with all activities. The detailed HTTP response took 243 ms. The local server returned identity encoding. Both views agreed on gross emissions, individual scopes, percentages and source metadata.
The heavy inventory returned 4,060 B in summary mode and 20,667,147 B with all activities. The detailed HTTP response took 1,650 ms. The local server returned identity encoding. Both views agreed on gross emissions, individual scopes, percentages and source metadata.

A second direct HTTP experiment alternated builds within every pair, using five scored requests per condition. Gzip sizes below come from compressing a separate response locally at level 6. The actual HTTP body used identity encoding.

| Fixture | View | Paired HTTP time | Received body | Local gzip level 6 |
| --- | --- | --- | --- | --- |
| small | summary | 53 ms → 51 ms | 3,895 B | 524 B |
| small | default | 254 ms → 215 ms | 37,682 B | 2,493 B |
| heavy | summary | 82 ms → 82 ms | 4,060 B | 542 B |
| heavy | default | 1,422 ms → 1,720 ms | 20,667,147 B | 890,964 B |

The final server repeated the sector flow in three cold contexts, including a real source drawer in each. The two endpoints used five warmed requests per view. This series ran each build as a group. The browser first-row and paired HTTP series above alternated builds.

| Final production server | Stationary table after Playwright click | Source drawer | Warm summary HTTP | Warm detail HTTP |
| --- | --- | --- | --- | --- |
| Small | 1,220 ms → 1,134 ms | 378 ms → 343 ms | 105 ms → 47 ms | 228 ms → 165 ms |
| Heavy | 1,165 ms → 878 ms | 355 ms → 259 ms | 94 ms → 74 ms | 1,501 ms → 1,457 ms |

## Chat and onboarding


| Eligible city home, three cold visits per build | Previous head | Revised |
| --- | --- | --- |
| Open to editable input | 26.7 ms | 33.2 ms |
| Open to focused input | 59.7 ms | 65.0 ms |
| Reopen retained draft | 15.0 ms | 19.3 ms |
| All eligible-route startup JS | 635,904 B | 636,294 B |
| Chat-related startup JS | 15,800 B | 15,800 B |
| Chat startup chunks | 3 | 3 |

The signed-out login and public city dashboard rendered without a launcher. The eligible route retained its draft across Escape and reopen, and held focus in the composer. The chat endpoint received zero requests. The hardware-dependent parse and evaluation figures below use Chrome trace events attributed by chunk URL. Background parse can overlap foreground work.


| Build | Observed chat chunks before open, encoded bytes | Background parse | Inclusive script evaluation |
| --- | --- | --- | --- |
| Prior | `3lkewu8um4zt_.js` (249 B), `038aml59fc8wg.js` (715 B), `2219mm625yrp9.js` (14,836 B) | 3.09 ms | 4.22 ms |
| Revised | `3lkewu8um4zt_.js` (249 B), `038aml59fc8wg.js` (715 B), `2219mm625yrp9.js` (14,836 B) | 4.67 ms | 3.79 ms |

On the excluded auth route, total startup JS measured 584,763 B → 585,370 B. Observed chat-related startup chunk counts were 0 → 0.
On the excluded public route, total startup JS measured 902,645 B → 630,371 B. Observed chat-related startup chunk counts were 0 → 0.

The original illustration measured 997,270 B on disk and 304,191 B under local Python gzip level 9 (zlib 1.3). The asset A/B used the same onboarding page with its original SVG or its responsive WebP selected before paint. The browser requested one illustration in each visit.

| Device | Artwork, three visits | Actual HTTP transfer | Heading visible | Artwork visible |
| --- | --- | --- | --- | --- |
| Mobile | SVG | 303,113 B | 718 ms | 6,841 ms |
| Mobile | WEBP | 100,394 B | 736 ms | 2,020 ms |
| Desktop | SVG | 303,113 B | 206 ms | 644 ms |
| Desktop | WEBP | 46,420 B | 252 ms | 573 ms |

Both PR revisions already served the responsive WebP. The SVG comparison isolates the existing asset choice. Paint comes from the first filmstrip frame matching the heading or illustration. One of three WebP mobile screenshots caught a transient blank content area late in hydration. That same filmstrip showed both the heading and the illustration earlier. Every paint was scored against the same nonblank reference for its device and format. The desktop and phone retained their illustration and heading positions. The pre-existing fixed-width description and button group extend past the narrow viewport.

## Verification

The focused regression run passed 15 Jest suites and 191 tests, with four existing skips. Chromium passed seven Playwright cases including authentication setup, disclaimer acceptance, keyboard focus and reopening. The production build completed compilation, type checking and prerendering. The first invocation stopped at the dependency advisory after prerendering and the same locked build succeeded on retry. ESLint reported no errors and one existing hook dependency warning in the inventory home page.

The populated and inventory-free dashboard responses matched the previous head field by field for the authorized member, including branding, inventories, population and widget payloads. The separate organization endpoint matched the branding. Private-dashboard tests covered city members, project and organization owners, system administrators, unrelated users, missing cities and expired modules. The private overview now returns 403 to an unrelated signed-in account. Explicit inventory risk calls preserve their existing contract, including published inventories. GHGI sector tests covered omitted and negative rows, values without activities, tied sources, scope percentages and large exact integers.

The final builds also repeated three cold visits per head and condition for an inventory-free city, an HTTP 503 and an upstream that accepted requests indefinitely. The empty-city header took 2.01 s → 1.91 s. With a 503 the two healthy controls took 3.00 s → 2.62 s. In all three hung-upstream controls the prior build still had no city header or inventory control after eight seconds. On the final build the header appeared at 1.89 s, the inventory and action controls at 2.29 s and the risk request completed with an empty result at 5.25 s. A successful risk service slower than five seconds will also reach this deadline. Production boundary and forecast services were unavailable locally.

The [per-run samples](./application-performance-samples.csv) contain the observed timing distributions. The sector browser runner accepts inventory IDs after the script name and the same three environment variables as the dashboard runner. Set `BENCH_TABLE_FRAME=1` to record the first visible data row in addition to the Playwright table check.

## How to repeat the dashboard measurements

Run two production builds on separate ports against the same disposable PostgreSQL database. Use the same signed-in city member on both. The artwork and chat fixture setup is described in the [original benchmark](./application-performance.md). The populated fixture has two inventories, historical emissions, a ranked mitigation action named “Benchmark mitigation action,” and all three modules enabled. The newer inventory is private. The alternate city is in the same project and has no inventories. Point both servers at one local risk fixture returning “Synthetic Flood Risk.” Its two independent HTTP requests each wait 30 ms or 1,400 ms. For the failure and hang controls it returns 503 or accepts the connections without replying.

From the app directory, set the three environment variables for each server and run the following commands.

```sh
BENCH_URL="$server" BENCH_CITY_ID="$city" BENCH_STORAGE_STATE="$state" \
  node benchmarks/dashboard-browser.cjs hard
node benchmarks/dashboard-api.cjs "$city" "$prior" "$priorState" "$revised" "$revisedState"
node benchmarks/dashboard-api.cjs "$city" "$prior" "$priorState" "$revised" "$revisedState" --page
BENCH_URL="$server" BENCH_CITY_ID="$sectorCity" BENCH_STORAGE_STATE="$state" \
  node benchmarks/sector-browser.cjs "$heavyInventory" "$smallInventory"
```

The browser runner also accepts `spa`, `warm`, `mobile`, `empty`, `failure` and `hung`. Use `hard --interact` to expand a history year and navigate to the inventory. Use `hard --all-sections` to open the history, scroll the sector table and wait for the forecast, stationary-energy and other-scope-3 requests to settle. The runner uses an English-language fixture with a 2024 inventory. For the empty case, supply the empty city's ID. For Firefox or WebKit, set `BENCH_BROWSER`. Set `BENCH_NATIVE_CACHE=1` for the native-cache duplicate-request check.

One coordinator ran timed work serially. The dashboard comparison alternated which build ran first within each pair. The database was warm. The dashboard timing series warmed both production servers before scoring. Each cold visit used a new browser context, the same viewport and a local-only network. The warm comparison primed the dashboard, visited city home and returned in the same document. Browser routing disables HTTP caching in that probe, while the app's client cache survives the return. Sector, chat and artwork used cold browser caches. First-table timings alternated the builds. The tab/drawer and chat runs used sequential groups per build. The SVG/WebP experiment alternated the chosen asset within each pair. Their three-visit medians are sensitive to machine load. The mobile profile used a Pixel 7, 4× CPU slowdown, 120 ms latency and a 200,000 B/s downlink. No load tests overlapped a build or browser measurement.

Header and control timings use a browser animation-frame check for a laid-out, visible element. Widget readiness also verifies that the inventory button passes a Playwright trial click and the expected climate risk is visible. The history milestone additionally requires the real action and year control. Onboarding uses screenshot filmstrips to measure paint. Pool acquisition and PostgreSQL driver times are summed across statements in a request, so overlapping waits can exceed elapsed time. Each load-test batch starts all its clients together and completes before the next build is measured.
