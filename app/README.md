# CityCatalyst

`app/` is the main CityCatalyst web app: the Next.js frontend and the REST API in
one, plus the PostgreSQL migrations and seeders. It calls the Global API, Climate
Advisor, HIAP, hiap-meed and the external core-identity-service; their URLs are in
`env.example`. Agent conventions are in [`AGENTS.md`](./AGENTS.md) and the root
[`AGENTS.md`](../AGENTS.md).

## Prerequisites

- git, Node.js 22 (version in `.nvmrc`) and npm.
- Docker (optional), for the local database and the container image.
- On Windows, run the shell scripts under WSL2, and in Docker Desktop enable
  `Settings > Resources > WSL integration` for your distribution.

## Installation

```bash
git clone https://github.com/Open-Earth-Foundation/CityCatalyst.git
cd CityCatalyst/app
npm install
cp env.example .env
```

`env.example` is the full list of settings. In production, use a fresh
`NEXTAUTH_SECRET` and set `NEXTAUTH_URL` and `HOST` to the deployed origin.

### Database

With Docker, from `app/` start PostgreSQL with the values `env.example` expects
(user `citycatalyst`, password `development`, database `citycatalyst`, port 5432):

```bash
bash scripts/start-db.sh
```

Without Docker, create the user and database yourself, then set
`DATABASE_PASSWORD` in `.env` to the password you chose (`env.example` uses
`development`):

```bash
createuser --pwprompt citycatalyst
createdb citycatalyst -O citycatalyst
```

On the first run, on either path, run in this order:

```bash
npm run db:migrate      # schema
npm run db:seed         # GPC sectors, emission factors and other reference data
npm run sync-catalogue  # data sources from the Global API
```

Re-run `npm run db:migrate` after pulling schema changes.

### Environment

Sign-in needs the separate core-identity-service, which is not in this
repository. Run it at `IDENTITY_ISSUER` (locally `http://localhost:3001`),
register a client and fill in the `IDENTITY_*` and `NEXT_PUBLIC_IDENTITY_*`
values as `env.example` describes. There is no local login.

PDF inventory import needs `AWS_FILE_UPLOAD_S3_BUCKET_ID`,
`AWS_FILE_UPLOAD_REGION` (set it explicitly: not every code path has a default),
AWS credentials, `MISTRAL_API_KEY` and `CC_CRON_JOB_API_KEY`. Every PDF import
calls Mistral OCR, a paid API. CSV and XLSX imports fall back to BYTEA storage
locally.

Background work (PDF OCR, webhook deliveries, bulk inventory import, bulk HIAP
jobs and retention) runs only when something calls `/api/v1/cron/<job>` with
`Authorization: Bearer <CC_CRON_JOB_API_KEY>`. In clusters, Kubernetes CronJobs
(`k8s/cc-*.yml`) do this; locally nothing does, so these jobs do not progress
unless you call the routes yourself. Webhooks are described in
[`docs/WebhooksArchitecture.md`](../docs/WebhooksArchitecture.md).

Concept Note Builder needs the `climate-advisor` service running at
`CA_BASE_URL` (`http://localhost:8081`), with its own `CNB_DATABASE_URL`
configured and migrated. Also add `CC_SERVICE_API_KEY` to `.env`; it is not in
`env.example`. It must equal Climate Advisor's `CC_API_KEY`. Without it, calls
to Climate Advisor (Concept Note Builder, chat, PDF OCR delivery) fail with
`CC_SERVICE_API_KEY is not configured`.

### Runtime public environment variables

Allowlisted `NEXT_PUBLIC_*` values are injected per request as `window.__ENV`
(`src/modules/shared/runtime-env/`), so one image serves every deployment. Dev
mode hides static-prerender bugs, so check injection against a production build:
build with the public variables unset, start with a known value, for example
`NEXT_PUBLIC_FEATURE_FLAGS=CCRA_MODULE npm start`, and inspect `window.__ENV` in
the browser console. Clear any `qa_feature_flags` localStorage override first;
it can mask the result.

### OAuth access tokens

- Changing `OAUTH_ISSUER` or `OAUTH_AUDIENCE` on a running system invalidates
  every issued token; users and apps must authorize again.
- Never commit a real `OAUTH_SIGNING_KEY`. Tests create a throwaway key with
  `setupOAuthSigningKey` in `tests/helpers.ts`.
- Remove a public API endpoint only after a deprecation window with
  `Deprecation` and `Sunset` headers. The `platform-contracts` workflow blocks
  silent removal.

## Running

```bash
npm run create-admin
npm run dev
```

`npm run create-admin` creates an admin profile for `DEFAULT_ADMIN_EMAIL` with a
new userId and prints it; an existing user is left unchanged. The account in the
identity service must use that userId as its `sub`, or sign-in fails.
`npm run dev` serves http://localhost:3000; check the log if that port was taken.

For HIAP features, with access to the dev cluster, forward the service to the
port `HIAP_API_URL` expects (`http://localhost:8080`):

```bash
kubectl port-forward svc/hiap-service-dev 8080:80
```

### Docker

```bash
docker build -t ghcr.io/open-earth-foundation/citycatalyst .
docker run --env-file .env -p 3000:3000 ghcr.io/open-earth-foundation/citycatalyst
```

- `DATABASE_HOST=localhost` points at the container itself. Use the database
  container's hostname on a shared Docker network, or a host gateway.
- The image does not migrate. Run `npm run db:migrate` and `npm run db:seed`
  from the checkout first.

### End-to-end tests

```bash
npx playwright install --with-deps  # once
npm run build
npm run e2e:test
```

- Playwright starts `npm run start`, but outside CI it reuses any server already
  on port 3000 (`E2E_PORT` changes the port). A reused server lacks
  `PLAYWRIGHT_TEST=1`, so rate limiting and server analytics stay on, and it
  lacks the stub identity settings. Its feature flags must match the test
  environment.
- Playwright loads the test-mode env files and ignores `.env.local`, but a
  reused dev server loads `.env.local`.
- Concept Note Builder specs (`e2e/concept-note-*.spec.ts`) run only when
  `NEXT_PUBLIC_FEATURE_FLAGS` contains both `CONCEPT_NOTE_BUILDER` and
  `CA_SERVICE_INTEGRATION`.
- Global setup deletes and re-creates the E2E admin in the database that the
  test-mode env points at.

### Checks

Run `npm run check` and `npm run check:baselines -- <base>`; the root
[`AGENTS.md`](../AGENTS.md) says when and how.
