# Production-like benchmark stack

Measures a built image the way it runs when deployed: the `release` image, 1 CPU and 2 GiB
for the web container (`k8s/cc-web-deploy.yml`), PostgreSQL 15 with 1 CPU and 1 GiB
(`k8s/cc-db-deploy.yml`), and an nginx proxy in front that behaves like the ingress
controller (HTTP/2 and TLS towards the browser, HTTP/1.1 keep-alive towards the app, no
gzip). Local tooling only: nothing here runs in CI.

The containers sit on a Docker network without internet access. A production build always
starts its monitoring and analytics clients, and a test run must not reach their real back
ends.

Results and working files go to `$PERF_HOME` (default `~/.cache/citycatalyst-perf2`).

## One-time setup

1. A fixture database dump and its id file in `$PERF_HOME`:

   ```bash
   cd app
   export PERF_HOME="${PERF_HOME:-$HOME/.cache/citycatalyst-perf2}"
   mkdir -p "$PERF_HOME"
   createdb cc_app_perf                      # any PostgreSQL you can reach; the name must contain "perf"
   DATABASE_NAME=cc_app_perf npm run db:migrate
   DATABASE_NAME=cc_app_perf npm run db:seed
   DATABASE_NAME=cc_app_perf PERF_FIXTURE_OUTPUT=$PERF_HOME/fixtures.json \
     npx tsx scripts/perf/seed-app-perf-fixture.ts
   pg_dump --no-owner cc_app_perf > $PERF_HOME/fixture.sql
   ```

   The fixture is synthetic: one user, a city with ten inventories (a 20,160-activity
   Stationary Energy sector in 2024), and a city without inventories. After a migration is
   added, migrate the fixture database and dump it again.

2. The stack:

   ```bash
   scripts/perf/prodlike/stack.sh env      # container env file with generated secrets
   scripts/perf/prodlike/stack.sh db-up
   ```

3. Images to compare. The real thing is the Dockerfile's `release` target:

   ```bash
   docker build --target release -t cc-web:base .        # from a checkout of the base commit
   docker build --target release -t cc-web:new .         # from the branch
   ```

Authenticated runs mint a local NextAuth fixture session with the generated secret in
`$PERF_HOME/web.env`, matching the offline E2E approach. They do not call the removed
credentials endpoint or measure the external Identity login flow. Session minting accepts
only localhost addresses; keep the stack's HTTPS `NEXTAUTH_URL` setting even when timing
API calls over its plain HTTP port.

## Measuring

```bash
# Three server rounds per image, alternating, then page loads for all images side by side.
scripts/perf/prodlike/compare.sh run1 3 base=cc-web:base new=cc-web:new
node scripts/perf/prodlike/summarize.mjs run1 base new
```

| Script                              | What it does                                                                                                                                                                                                                                                                                       |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stack.sh`                          | Starts and stops the database, the proxy and web containers in slots `a`-`d` (HTTP on 3200-3203, HTTPS and HTTP/2 on 3300-3303). `stack.sh mem <slot>` prints one memory sample.                                                                                                                   |
| `measure.sh <slot> <image> <label>` | One server run from a fresh container: time to ready, memory when idle, first request to every route, warm serial timings, 30 s of 8 clients with memory sampled every second, page-sized bursts after 20 idle seconds, memory at the end.                                                         |
| `api-bench.mjs`                     | The timing phases `measure.sh` uses (`first`, `warm`, `load`, `burst`), over the endpoints in `endpoints.json`.                                                                                                                                                                                    |
| `page-bench.mjs`                    | Desktop Chromium page loads over HTTPS and HTTP/2 for several builds in interleaved rounds, cold browser cache, on a no-delay profile and a 10 Mbps profile. `--survey` lists the API requests each page makes; `--dump` keeps the request waterfall; `--profile` writes main-thread CPU profiles. |
| `page-shots.mjs`                    | A screenshot and text fingerprint of every page per build, to confirm a faster build shows the same content.                                                                                                                                                                                       |
| `compare.sh`                        | Runs `measure.sh` and `page-bench.mjs` for a set of images.                                                                                                                                                                                                                                        |
| `summarize.mjs`                     | Prints medians and the change against the first image.                                                                                                                                                                                                                                             |
| `profile-summary.mjs`               | Summarises a V8 `.cpuprofile` by package and function. For the server: start the container with `-e NODE_OPTIONS="--cpu-prof --cpu-prof-dir=/prof" -v <dir>:/prof` and stop it with `docker stop`.                                                                                                 |

## Reading the numbers

- **Held memory** is anonymous plus kernel memory of the container: what the pod cannot
  give back. The kubelet's working set also counts active file pages such as the Node
  binary (about 65 MiB). On one machine the kernel charges those to whichever container
  touched them first, so the working set moves by that much between runs for reasons that
  have nothing to do with the build. Compare builds on held memory.
- **Content ready** in the page tables is the last moment a spinner or skeleton was on
  screen. **Settled** is the last response before the network went quiet; it includes
  requests a build leaves for idle time on purpose, so it can be later than content ready
  without the user waiting for anything.
- A page run ends when the network, the loading indicators and the main thread have all
  been quiet for 0.8 s. Largest contentful paint is reported but is a poor guide here: a
  page that shows its real content sooner can report a later LCP than one still showing a
  spinner.
- The rate limiters are off (`PLAYWRIGHT_TEST=1` in the env file), as in the Playwright
  suite. With them on, back-to-back runs hit the 200 requests per minute limit.
- External services (Global API, HIAP, Climate Advisor, OpenClimate) point at a closed
  port, so calls to them fail fast. Pages that depend on them show their error or empty
  state in every build.
- Run one measurement at a time. A build or test run on the same machine distorts timings.
  Two containers of the same image can differ by a few percent, so alternate the images and
  use the median of several rounds.

### TLS and profile filtering

Browser runs trust only the public-key fingerprint of `$PERF_HOME/tls/cert.pem` and accept only localhost targets. Run `stack.sh` to generate the local proxy certificate first. Node TLS verification remains enabled, and unrelated browser certificates are not ignored. `profile-summary.mjs --match` accepts case-insensitive literal text, not a regular expression. Result prefixes and build names are matched literally.
