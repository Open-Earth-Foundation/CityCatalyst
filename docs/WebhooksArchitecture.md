# Webhooks

CityCatalyst Core pushes typed, HMAC-signed domain events to partner HTTPS
endpoints, so integrations react to changes without polling
([CC-669](https://linear.app/openearth/issue/CC-669/webhooks-eventing-backbone-subscriptions-signed-delivery)).
Subscriptions are organization-scoped and managed by org admins through
`/api/v1/organizations/{organization}/webhooks` (Swagger on the routes) or the
admin **Manage Webhooks** tab. This document is the receiver and operator
contract.

## Runtime sequence

```mermaid
sequenceDiagram
  participant Domain as DomainMutation
  participant Emit as WebhookService.emitForCity
  participant DB as WebhookDelivery
  participant Cron as process_webhook_deliveries
  participant Sub as SubscriberURL

  Domain->>Emit: cityId, type, data
  Emit->>DB: insert pending rows for matching subscriptions
  Note over Domain,Emit: emit never throws into the request path
  Cron->>DB: select due rows; mark delivering
  Cron->>Sub: POST signed JSON envelope
  Sub-->>Cron: 2xx or error
  Cron->>DB: delivered / retry runAfter / failed / maybe disable sub
```

| Layer | Path |
| --- | --- |
| Event catalog | `app/src/backend/webhooks/events.ts` |
| CRUD + emit | `app/src/backend/webhooks/WebhookService.ts` |
| Delivery worker logic | `app/src/backend/webhooks/WebhookDeliveryService.ts` |
| Crypto / HMAC | `app/src/util/webhook-crypto.ts`, `app/src/util/webhook-signature.ts` |
| CRUD API | `app/src/app/api/v1/organizations/[organization]/webhooks/...` |
| Cron | `app/src/app/api/v1/cron/process-webhook-deliveries/route.ts`, `k8s/*process-webhook-deliveries.yml` |
| Models + migration | `app/src/models/WebhookSubscription.ts`, `app/src/models/WebhookDelivery.ts`, `app/migrations/20260814120000-create-webhook-tables.cjs` |

## Event taxonomy

Event types are `{domain}.{past_tense_verb}`, lowercase and dot-separated.
Every delivery POSTs this envelope:

```json
{
  "id": "550e8400-e29b-41d4-a716-446655440000",
  "type": "inventory.published",
  "created_at": "2026-08-10T08:00:00.000Z",
  "data": { "inventoryId": "...", "cityId": "...", "organizationId": "...", "year": 2024, "publishedAt": "..." }
}
```

- `id` is the delivery UUID, one per queued delivery to one subscription, not
  per business event. Receivers use it as the idempotency key.
- `created_at` is when CityCatalyst queued the event (ISO-8601 UTC).
- Versioning: new fields inside `data` may appear without notice. Breaking
  changes (removing, renaming or repurposing a field) get a new event type, for
  example `inventory.published.v2`. There is no top-level `api_version`; the type
  string is the contract identity.
- Each subscription lists the event types it wants (non-empty, emitted types
  only). There is no wildcard.

## Catalog

| Event type | When it fires | `data` fields |
| --- | --- | --- |
| `inventory.published` | `PATCH inventory/{inventory}` turns `isPublic` from false to true | `inventoryId`, `cityId`, `organizationId`, `year`, `publishedAt` |
| `plan.generated` | HIAP action plan newly created (same moment as the plan-ready email) | `planId`, `cityId`, `organizationId`, `rankingId`, `actionName`, `createdAt` |
| `datasource.connected` | `DataSourceService.applySource` succeeds (all connect paths) | `datasourceId`, `inventoryId`, `cityId`, `organizationId`, `datasourceName` (optional) |

`organizationId` is added by the emitter, resolved through city → project →
organization. When it cannot be resolved, nothing is queued and a warning is
logged. Unpublishing does not emit an event.

Reserved, not emitted yet (rejected in subscriptions): `inventory.unpublished`,
`inventory.deleted`, `datasource.disconnected`, `city.created`,
`organization.updated`.

## Secret lifecycle

- Create and `POST .../webhooks/{id}/rotate-secret` return the plaintext secret
  once, inside `data.secret`. List and get never return it. Rotation invalidates
  the old secret immediately.
- The secret is 32 random bytes encoded as base64url. Receivers use that string
  verbatim as the HMAC key; do not decode it.
- At rest it is encrypted with AES-256-GCM under `WEBHOOK_SECRET_ENCRYPTION_KEY`
  (a 32-byte key, base64 in the environment). It cannot be hash-only, because
  the worker must recover it to sign.

## Signed delivery contract

`POST` with `Content-Type: application/json`; the body is the envelope snapshot
taken at emit time, not reread from domain tables.

| Header | Value |
| --- | --- |
| `X-CityCatalyst-Event` | Event type |
| `X-CityCatalyst-Delivery` | Delivery UUID (`id`) |
| `X-CityCatalyst-Timestamp` | Unix time in seconds |
| `X-CityCatalyst-Signature` | `sha256=<hex>` of `HMAC-SHA256(secret, "${timestamp}.${rawBody}")` |

Receivers should verify against the exact raw body bytes, reject timestamps
outside a skew window (for example ±5 minutes), compare digests in constant
time, and deduplicate on the delivery id.

Delivery is at least once for queued rows: retries and overlapping workers can
repeat a POST. It is not guaranteed for every domain mutation, because retries
are bounded, disabled subscriptions are skipped and enqueueing is not
transactional (see below).

## Outbox retry and disable rules

- Up to 8 attempts. Retry delay `min(60 000 · 2^(attempt−1), 900 000)` ms, so the
  seven retries wait 1+2+4+8+15+15+15 = 60 minutes in total, plus up to five
  minutes of cron latency each.
- Retryable: network errors and HTTP 408, 429 and 5xx. Other non-2xx statuses,
  secret decryption failures and exhausted attempts mark the delivery `failed`.
- Every failed attempt, retryable or not, increments the subscription's
  `consecutiveFailures`. At 10 the subscription is disabled (`enabled=false`,
  `disabledAt` set). Success or an explicit re-enable resets the counter. Queued
  deliveries of a disabled subscription are marked `failed` without sending.
- `emit` runs after the domain write, in its own try/catch, outside the domain
  transaction: an enqueue failure or crash between the two loses the event, and
  the domain request still succeeds.
- The worker's selection and status updates are not an atomic claim or lease,
  so overlapping invocations can send duplicates.

## Operations

- Route: `POST /api/v1/cron/process-webhook-deliveries` with
  `Authorization: Bearer $CC_CRON_JOB_API_KEY`.
- CronJob `k8s/cc-process-webhook-deliveries.yml` (plus test and prod variants)
  runs every 5 minutes (`*/5 * * * *`) with `concurrencyPolicy: Forbid`, which
  limits overlap for that job only. The manifests declare no env; the deploy
  workflows (`.github/workflows/web-{develop,test,tag}.yml`) inject
  `CC_CRON_JOB_API_KEY` with `kubectl set env` after applying them.
- Each run processes at most 10 due `pending` or `delivering` rows sequentially,
  with a 15-second HTTP timeout, and purges `delivered` and `failed` rows created
  more than 30 days ago.
- `WEBHOOK_SECRET_ENCRYPTION_KEY` and `CC_CRON_JOB_API_KEY` are listed in
  `app/env.example`.
