# CityCatalyst

The main CityCatalyst web app: a Next.js frontend and backend with its
PostgreSQL migrations and seeders. Users reach it in the browser; it calls the
Climate Advisor and HIAP services.

## Prerequisites

- git
- Node.js v22 (see `.nvmrc`) and npm
- Docker (optional, for the local database)
- WSL2 on Windows, to run the shell scripts. Enable Docker Desktop
  `Settings > Resources > WSL integration` for your distro.

## Install

```bash
git clone https://github.com/Open-Earth-Foundation/CityCatalyst.git
cd CityCatalyst/app
npm install
```

## Database

Start PostgreSQL in Docker:

```bash
bash scripts/start-db.sh
```

Or create it yourself with `createuser citycatalyst` and
`createdb citycatalyst -O citycatalyst`.

## Configuration

```bash
cp env.example .env
```

`env.example` is the full list. A first run needs the `DATABASE_*` values,
`NEXTAUTH_SECRET`, `NEXTAUTH_URL` and `HOST`; the example values work with
`scripts/start-db.sh`.

- Concept Note Builder: run the `climate-advisor` service at `CA_BASE_URL`
  (`http://localhost:8081`), with its own `CNB_DATABASE_URL` set and migrated.
- PDF inventory import: needs `AWS_FILE_UPLOAD_S3_BUCKET_ID`,
  `AWS_FILE_UPLOAD_REGION`, AWS credentials, `MISTRAL_API_KEY` and
  `CC_CRON_JOB_API_KEY`.
- OAuth (`OAUTH_ENABLED` flag): needs `OAUTH_SIGNING_KEY`, an RSA key of 2048
  bits or more:

```bash
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072
```

## Run locally

```bash
npm run db:migrate
npm run db:seed
npm run sync-catalogue
npm run create-admin
npm run dev
```

Open http://localhost:3000 and sign in with `DEFAULT_ADMIN_EMAIL` /
`DEFAULT_ADMIN_PASSWORD` from `.env`. Re-run `npm run db:migrate` after pulling
schema changes.

For HIAP features, with access to the dev cluster:

```bash
kubectl port-forward svc/hiap-service-dev 8080:80
```

### Docker

```bash
docker build -t ghcr.io/open-earth-foundation/citycatalyst .
docker run -p 3000:3000 ghcr.io/open-earth-foundation/citycatalyst
```

## Tests and checks

```bash
npm run check        # ESLint, tsc and convention tests
npm run api:test     # Jest
npx playwright install --with-deps
npm run e2e:test     # Playwright
```

## Deployment

`.github/workflows/web-develop.yml` deploys to the dev EKS cluster on push to
`develop`. `.github/workflows/web-tag.yml` deploys to production on a
`vX.Y.Z` tag.

## Operational notes

- PDF imports send files to Mistral OCR, a paid API.
- Never commit a real `OAUTH_SIGNING_KEY`. Tests generate a throwaway key with
  `setupOAuthSigningKey` in `tests/helpers.ts`.
- Changing `OAUTH_ISSUER` or `OAUTH_AUDIENCE` in a live environment invalidates
  every issued token; all clients must authorize again.
- Remove a public API endpoint only after a deprecation window with
  `Deprecation`/`Sunset` headers. The `platform-contracts` workflow blocks
  silent removal.
