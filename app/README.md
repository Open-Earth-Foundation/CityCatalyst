# CityCatalyst

This is the main CityCatalyst Web app. This directory includes both the
frontend and backend code for the app, as well as database management scripts.

## Concept Note chat

Selecting a suggested answer or sending the card's custom text replies to that
specific question. If someone has already answered in another tab, the chat
refreshes its history and shows the accepted reply. If another tab opened a newer
chat, the send is refused with an explanation and the chat list offers the way back
to the latest chat; the unsent card text stays in place. Picking an option while
the card's own field holds text moves that text into the main composer, after any
text already there. While the workspace is open, **Use draft** retrieves other
unused inline text into the main composer for that chat.
Most cards only answer a question. When a preference is about the document,
Clima follows the answer with an action that prepares a proposed edit for review.
A card that prepares a change says so above its options. If an answer never
reached Clima, it is marked **Not sent**, Retry stays available and the card can
be answered again. Reopening a chat during a reply shows **Clima is still
replying…** and loads the saved answer when ready. An overlapping send is
declined and shows the same status; when the service saved nothing, the typed
message returns to that chat's composer (before anything typed since) and is
not resent automatically. A connection lost after Clima accepted a message
reloads history instead. **Retry** is available when Clima is idle
and the latest saved message has no reply.
A tall card opens at its question and first options rather than at its top.
Chat messages and custom answers are limited to the 8,000-character edit-request
limit: longer text stays in the field with a hint and cannot be sent.

**Answer in chat** on a chapter gap opens up to four questions in Clima, each
with suggested choices (possible answers, not source facts), free text, or
**Not decided yet**; a retry appears if generation fails. Answers become a
chapter edit proposal: accepting it closes the gap only when every part was
answered. **Answer later** leaves the gap open.

### Connection errors

Concept Note chat keeps request rejections separate from connection failures:
HTTP 401 asks the user to sign in, 403 explains the access restriction, and 404
asks them to reload the workspace. Other non-transient 4xx responses ask the
user to check the request. These errors clear any previous failed turn and do
not offer Retry. HTTP 408/429, server errors, transport failures, and stream
failures remain retryable. If an accepted reply stream disconnects, the workspace
checks history for the active or completed reply. A context-not-ready response
also clears a previous failed turn because Clima declined that new request.
The Next.js proxy retries non-streaming Climate Advisor GET and HEAD requests
on supported connection errors and timeouts. It allows up to three attempts, with
five seconds per attempt and a 16-second total deadline.

## Prerequisites

This guide assumes you have installed and access to the following tools:

1. git command line interface. Please follow [this link](https://git-scm.com/downloads) for installation instructions.
2. Node.js 22 (`^22.21.1` in `package.json`) and the node package manager npm. Please follow [this link](https://docs.npmjs.com/downloading-and-installing-node-js-and-npm) for installation instructions.
3. (optional) docker engine. Docker is not strictly necessary but recommended. It makes the setup of the database service much easier. Please follow [this link](https://docs.docker.com/engine/install/) for installation instructions.
4. (optional, Windows OS only) Windows Subsystem for Linux WSL2. This step is only needed for running the convenience shell scripts below e.g. for setting up the Postgres database via docker. Different Linux subsystems can be installed. The following link is for Ubuntu. Please follow [this link](https://ubuntu.com/desktop/wsl) for installation instructions.

## Installation

### Code

To install, clone the [CityCatalyst repository](https://github.com/Open-Earth-Foundation/CityCatalyst):

```bash
git clone https://github.com/Open-Earth-Foundation/CityCatalyst.git
```

Then, install the dependencies:

```bash
cd CityCatalyst/app
npm install
```

### Database

#### Automated setup via Docker

For a quick setup, run `scripts/start-db.sh`, which will launch a PostgreSQL Docker image with the right configuration.

Note for Windows users only: Make sure you run this script in the WSL2 environment. Since WSL2 does not share the same resources as the Windows host system, you have to configure the integration of docker with the WSL2 system. For this, open Docker Desktop, go to `Settings > Resources > WSL integration` and activate `Enable integration with my default WSL distro` and make sure your Linux distribution is listed and enabled.

From `CityCatalyst/app`, run:

```bash
bash scripts/start-db.sh
```

If you use this script, continue at [Environment](#environment). Otherwise continue below ⬇️ with the manual setup of the database service.

#### Manual setup

You'll need to run a [PostgreSQL](https://www.postgresql.org/) database, locally or remotely.

You'll need access to the `psql`, `createuser`, and `createdb` commands.

Create a database user:

```bash
createuser --pwprompt citycatalyst
```

Then, create the database

```bash
createdb citycatalyst -O citycatalyst
```

You'll need to have environment variables set up for the database connection.
You can do this by creating a `.env` file in the `app` directory. If you've followed the
above directions, You should just be able to copy the `env.example` file:

```bash
cp env.example .env
```

Set `DATABASE_HOST`, `DATABASE_NAME`, `DATABASE_USER`, and `DATABASE_PASSWORD`
in `.env` to match your database configuration. The example uses password
`development`; use the password you chose for manual setup.

Finally, you can run the database migrations:

```bash
cd CityCatalyst/app
npm run db:migrate
```

You'll need to re-run the migrations whenever you make changes to the database schema.

You can then run the seeders, which will fill the database with the required data for the GPC format (sectors, subsectors, subcategories etc.):

```bash
npm run db:seed
```

If necessary, you can undo individual migrations with `npm run db:migrate:undo` and seeders with `npm run db:seed:undo`.

To download the current set of data sources from the global API, run the following command:

```bash
npm run sync-catalogue
```

### Environment

Copy `env.example` to a file called `.env`.  
Set `NEXTAUTH_SECRET` and `NEXTAUTH_URL` for authentication; the example supplies
local development values. Use a fresh secret and the deployed origin in production.

GHGI inventory PDFs use the durable CC-owned Mistral OCR pipeline. PDF uploads
require `AWS_FILE_UPLOAD_S3_BUCKET_ID` and AWS credentials because Mistral
receives a short-lived presigned URL. Set `AWS_FILE_UPLOAD_REGION` for your bucket
(defaults to `us-east-1`). Set
`MISTRAL_API_KEY` and `CC_CRON_JOB_API_KEY`; a separately managed scheduler must
invoke the processor endpoint. CSV/XLSX imports retain the local BYTEA fallback.
Outbound webhooks encrypt subscription signing secrets with
`WEBHOOK_SECRET_ENCRYPTION_KEY` (32-byte AES-256-GCM key, base64) and drain
deliveries via the same cron auth as PDF OCR. See [Webhooks architecture](../docs/WebhooksArchitecture.md).
Source PDFs have one fixed 20 MB product limit
(`20 * 1024 * 1024` bytes) shared by the upload validator and OCR worker. See
`env.example` for timeout, lease, concurrency, and model configuration.

To use Concept Note Builder locally, run the sibling `climate-advisor` service
at `http://localhost:8081`. The copied `env.example` enables
both `CA_SERVICE_INTEGRATION` and `CONCEPT_NOTE_BUILDER` and sets
`CA_BASE_URL` to that address. Climate Advisor must also have its independent
`CNB_DATABASE_URL` configured and migrated.

### CityCatalyst-to-Climate-Advisor user tokens

CNB, chat, PDF OCR delivery, and Stationary Energy use the shared server-side
`src/backend/climate-advisor-token.ts` client. It caches validated user tokens
until 10 minutes before expiry and shares one pending issuance (including retries)
between concurrent calls for the same user. Tokens are user-scoped; inventory IDs
remain request context. Returned `expires_in` is the remaining lifetime, including
when a cached token is attached to a new chat thread.

The cache holds at most 1,000 tokens per process, evicts least-recently-used entries,
and resets when `HOST`, `CC_SERVICE_API_KEY`, or `VERIFICATION_TOKEN_SECRET` changes.
Expired entries are removed on access or insertion. Tokens are not written to the
Next.js fetch cache. New processes and different pods start cold independently;
no sticky sessions or distributed cache are required. Identity and resource
permissions are still checked by the existing authorization boundaries.

Cold-cache issuance retries transport failures, timeouts, and HTTP 502/503/504 at
most twice after the initial attempt. Each attempt has a three-second deadline
covering headers and body reading. Backoff is 200 ms then 400 ms, each with 0–100 ms
jitter, for a maximum configured budget of 9.8 seconds. Other HTTP failures and
malformed token responses are not retried or cached. Actual CA operations are
not replayed by this client; OCR retains its separate durable delivery retries.

Exhausted issuance preserves its final upstream HTTP status; network failures map
to 502 and timeouts to 504. JSON routes use the existing API error envelope with a
sanitized message. Chat messages retain their SSE error-event contract. Logs
include attempt, status, failure category, duration, and whether another retry
will follow, without tokens, service keys, headers, or upstream response bodies.
After deployment, compare token issuance volume and exhausted-retry logs during
workspace refreshes, including after a pod restart. Rollback requires only a code
revert, with no database migration.

### OAuth signing key

OAuth 2.0 (the `OAUTH_ENABLED` feature flag) signs access tokens, refresh tokens and
OpenID Connect id_tokens with its own RS256 key pair in `OAUTH_SIGNING_KEY`. (Authorization
codes are opaque random values stored in the database, not signed.) It is separate
from `VERIFICATION_TOKEN_SECRET`, which still signs invites, email verification and
Climate Advisor user tokens. The code is in `src/lib/auth/oauth-signing.ts`.

`OAUTH_SIGNING_KEY` is a PEM private key of 2048 bits or more. Line breaks may be
written as `\n` so the key fits on one line, for example in a GitHub secret. Make one with:

```bash
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072
```

- Only needed when `OAUTH_ENABLED` is on. Nothing checks it at startup. If it is
  missing or invalid, `/api/v1/token` and `/.well-known/jwks.json` answer 500 and log why.
- The `kid` token header is derived from the public key (RFC 7638), so there is no
  key id to set.
- Bearer tokens are told apart by their signature algorithm. An RS256 token is checked
  against this key. An HS256 token is checked against the shared secret and is never
  accepted as an OAuth token. Each path accepts only its own kind.
- Every OAuth token carries its kind in the JWT `typ` header (`at+jwt` for access
  tokens, `oauth-refresh+jwt` for refresh tokens, `JWT` for id_tokens), and
  `verifyOAuthToken` requires the expected kind. Without it, all kinds would verify as
  each other, for example a refresh token as a bearer token or an access token as a
  refresh token.
- Tokens issued before this key existed were signed with the shared secret and stop
  working. Clients must authorize again.
- Never commit a real key. Tests create a throwaway key in memory
  (`setupOAuthSigningKey` in `tests/helpers.ts`).

### Verifying access tokens (issuer, audience and keys)

The API checks every OAuth access token for its signature, RS256, token type (`at+jwt`),
issuer, audience and expiry. This needs no database. Three optional settings control it
(`src/lib/auth/oauth-config.ts`). With none set, the API behaves as it always has: it
verifies with the public half of `OAUTH_SIGNING_KEY` and expects `HOST` as issuer and audience.

| Variable | Meaning | Default |
| --- | --- | --- |
| `OAUTH_JWKS_URI` | Fetch the verification keys from this URL (an authorization server that runs elsewhere). Keys are cached for an hour, and a token with an unknown `kid` refetches (at most every 30 seconds), so key rotation needs no restart. | Unset: use the local key |
| `OAUTH_ISSUER` | The `iss` of issued tokens, and the `iss` the API requires. | `HOST` |
| `OAUTH_AUDIENCE` | The `aud` of issued tokens, and the `aud` the API requires. Names the API, not the host a request arrived on. | `HOST` |

- Answers: an invalid token is a **401**. If the key server cannot be reached the API
  answers **503**, so clients keep their token and retry. Keys that are already cached keep
  working during an outage.
- After the signature checks, the API still looks up that the user authorized the app
  (`isGrantActive`, `src/backend/oauth/grants.ts`) and loads the user row for the role.
  Revoking an app therefore takes effect on the next request. A token for a user who no
  longer exists is a 401.
- Changing `OAUTH_ISSUER` or `OAUTH_AUDIENCE` on a running system invalidates the tokens
  already issued, so users and apps must authorize again.

### OpenID Connect

The OAuth server also acts as an OpenID Connect provider (code flow with PKCE S256,
public clients). When a client asks for the `openid` scope, `/api/v1/token` returns an
`id_token` next to the access token. All endpoints need `OAUTH_ENABLED`.

| Endpoint | Purpose |
| --- | --- |
| `/.well-known/openid-configuration` | Discovery document. Also served at `/.well-known/oauth-authorization-server` (RFC 8414). |
| `/.well-known/jwks.json` | Public key (JWK) that verifies id_tokens and access tokens. |
| `/api/v1/oauth/userinfo` | Claims for the access token's user. GET and POST. Needs the `openid` scope. |
| `/api/v1/auth/code` | Issues the authorization code. Accepts an optional `nonce`. |

- **Authorization codes** are 256 random bits, valid for 60 seconds, usable once. Only
  the SHA-256 hash is stored (table `AuthorizationCode`). A code is spent by its first
  exchange attempt, even a failed one. Codes that are in flight during a deploy stop
  working.
- **id_token** (RS256, 15 minutes): `iss`, `sub` (the CityCatalyst user id), `aud` (the
  client id), `email`, `name`, `org_ids`, `amr` (`["pwd"]`, or `["pwd","otp"]` when the
  user has two-factor authentication on) and the `nonce` from the request. It is for the
  client and cannot be used to call the API. `email_verified` is left out because
  CityCatalyst does not record it. No id_token is issued when a token is refreshed.
- `/api/v1/oauth/metadata` is **deprecated**. It returns the same document with
  `Deprecation`, `Sunset` and `Link` headers. It stays until the sunset date
  (`LEGACY_METADATA_SUNSET` in `src/backend/oauth/discovery.ts`) because the public
  API contract only allows removing an endpoint after a deprecation window.

## Running

### Development

To run the app in development mode, run:

```bash
cd CityCatalyst/app

## if you have copied and renamed the env.example file in the step under 'Environment',
## skip the next line otherwise remove the comment in the next line
#cp env.example .env

## set up your database credentials in .env file

npm run db:migrate

npm run db:seed

## set up login in credentials
npm run create-admin

npm run dev
```

The standard port is 3000 and the application can be opened at http://localhost:3000. Please check the log outputs, if a different port has been used.

Log in with `DEFAULT_ADMIN_EMAIL` and `DEFAULT_ADMIN_PASSWORD` from `.env`
after running `npm run create-admin`. The example values are
`johndoe@example.com` and `password`; the script leaves an existing user unchanged.

#### HIAP

To connect to the HIAP prioritizer/plan creator, run
kubectl port-forward svc/hiap-service-dev 8080:8080

### Docker

You can also run the app in a Docker container. To do so, you'll need to build the Docker image:

```bash
cd CityCatalyst/app
docker build -t ghcr.io/open-earth-foundation/citycatalyst .
```

Then, you can run the app in a container:

```bash
docker run --env-file .env -p 3000:3000 ghcr.io/open-earth-foundation/citycatalyst
```

Configure `DATABASE_HOST` in the supplied environment for a database reachable
from inside the container. `localhost` inside Docker refers to the container
itself; use the database container's hostname on a shared Docker network or an
appropriate host gateway. Run migrations and seeders from the local checkout
before starting the release image.

### End to end testing

We use Playwright to run automated E2E tests.

Setup: `npx playwright install --with-deps`

Build first with `npm run build`, then run `npm run e2e:test`. Playwright starts
`npm run start` (the production server) unless it can reuse an existing local
server. The suite needs its configured database; global setup creates its test
admin account.

Concept Note Builder (CNB) tests use `e2e/concept-note-*.spec.ts` filenames.
The default Playwright configuration excludes these files unless
`NEXT_PUBLIC_FEATURE_FLAGS` contains both `CONCEPT_NOTE_BUILDER` and
`CA_SERVICE_INTEGRATION`. Other E2E tests remain selected regardless of these flags.
Keep new CNB feature tests under the same filename pattern.

Playwright loads the app's test environment before selecting tests: shell variables
take precedence over `.env.test.local`, `.env.test`, and `.env`, in that order.
`.env.local` is not loaded in test mode. When reusing an existing local server,
ensure its feature flags match the test runner's environment.

From `app/`, inspect the selected tests with `npx playwright test --list`, or run
only CNB tests with `npx playwright test concept-note-` when both flags are enabled.

### API unit tests

Run: `npm run api:test`
