# Personal data: access, consent, and retention

This note is for partner legal and data-protection review. It describes what CityCatalyst stores about a person, how that person (or an administrator) can export it, how cookie consent is recorded, and how retention runs on a schedule.

It is an engineering description of the controls in this repository. It is not a data-processing agreement, a record of processing activities, or a data-protection impact assessment.

## What counts as personal data here

The list of tables is `app/src/util/gdpr/personal-data-inventory.ts`. The export refuses to run if an inventoried table has no collector in `app/src/backend/gdpr/DsarExportService.ts`. It does not automatically detect personal-data tables or fields missing from the inventory.

Covered today:

- Account profile (`User`): name, email, title, picture, language, number format, role, default city and inventory, whether two-factor authentication is on, last sign-in, anonymization time.
- Memberships: city, organization admin, project admin.
- Invitations to a city, organization, or project, matched by user id or by the same email address.
- An organization row only when its contact email is the person's email.
- File metadata the person uploaded or imported (file name, type, status, city). File bytes are not exported. `ImportedInventoryFile.s3Key` is omitted; `UserFile.fileReference` and `UserFile.url` are included.
- API tokens the person created (name, prefix, scopes, expiry, last use). The token hash is not exported.
- OAuth clients the person authorized.
- Webhook endpoints the person created (name, URL, events). The signing secret is not exported.
- Jobs the person started: high-impact action rankings, bulk inventory imports, MEED rankings, and catalog rows attributed to them.
- Consent history.
- Retention actions whose subject is that user.

The export treats greenhouse-gas inventory contents as city data. That scope does not establish that uploaded documents or free-text fields cannot contain personal data. The export includes the fact of membership and of upload. It does not include emission values.

Password hashes, two-factor secrets, and recovery-code hashes are not selected and are not written into the file. Token hashes and webhook secrets are omitted the same way. The export still includes `twoFactorEnabled`, so the person can see that two-factor authentication is on without receiving the secret.

## Access (DSAR)

| Who | Request |
| --- | --- |
| The signed-in person | Settings → Account → Your data, or `GET /api/v1/user/data-download?format=json` or `format=csv` |
| An OEF administrator, for a user id | `GET /api/v1/admin/users/{userId}/data-download?format=json` or `format=csv` |

JSON is one document: export time, privacy-policy version, the inventory, and one array per table. CSV is one file with columns `dataset`, `record_id`, `field`, `value`. Both are returned as downloads and are not cached.

Each table is capped at 5,000 rows. If a table is cut off, `truncation` in the JSON names that table.

Account deletion (`POST /api/v1/auth/delete`) is separate. It removes the user row. It is not the access export.

## Consent

Cookie and marketing choices are stored in `ConsentRecord`. Each grant or withdrawal is a new row. Rows are not overwritten.

A row records:

- consent type: `analytics` or `marketing`
- status: `granted` or `withdrawn`
- privacy-policy version, stamped by the server (`PRIVACY_POLICY_VERSION` in `app/src/util/gdpr/constants.ts`, currently `2026-09-28`)
- source: `cookie_banner`, `account_settings`, or `api`
- time
- user id, when the person is signed in
- browser subject key, so a choice made before sign-in can be tied to the account later
- user agent and IP address, kept as evidence of the event

The cookie banner still sets the browser cookie that turns analytics on or off. It also posts the same decision to `POST /api/v1/consent`. Accept is a grant. Decline, and closing the banner, are withdrawals. If that post fails, the banner still closes and the cookie still applies; the server row is missing until a later choice.

When a signed-in request includes a subject key, earlier anonymous rows for that key get the user id filled in. Status, time, and policy version on those rows stay as written.

Query:

- `GET /api/v1/user/consent` for the signed-in person
- `GET /api/v1/admin/users/{userId}/consent` for an administrator

The response is the full history, newest first, and the latest status per type.

The consent foreign key specifies `ON DELETE SET NULL`, but the migration also requires a user id or subject key. A consent row without a subject key can therefore block deletion when clearing its user id would violate that constraint. Retention anonymization keeps the user row and does not trigger this foreign-key action.

## Retention

The repository supplies Kubernetes cron-job manifests configured to call `POST /api/v1/cron/enforce-retention` at 03:15 UTC. The schedule sets `timeZone: UTC`, so it does not follow the cluster's local zone. The call uses `Authorization: Bearer $CC_CRON_JOB_API_KEY`. The job changes nothing unless `GDPR_RETENTION_ENABLED=true` on the web pod. `k8s/cc-ingress.yml` configures an NGINX deny rule for `/api/v1/cron/`; that rule does not replace the handler's bearer check, so every environment must configure a nonempty `CC_CRON_JOB_API_KEY`. Manifests:

- `k8s/cc-enforce-retention.yml`
- `k8s/test/cc-test-enforce-retention.yml`
- `k8s/prod/cc-prod-enforce-retention.yml`

The cron manifests do not inject the required key, and the checked-in web deployment workflows do not apply these retention cron manifests. An operator must deploy and configure the job, supply its key, and enable retention on the web pod before scheduled execution can be assumed.

The windows are environment variables on the web pod. Unset or blank numeric variables use defaults. Other values must parse as integers from 1 to 36,500 for day windows, or 1 to 1,000 for batch size; otherwise configuration parsing fails, even when retention is disabled.

| Variable | Default | Effect |
| --- | --- | --- |
| `GDPR_RETENTION_ENABLED` | unset | Must be `true` or the run logs a skip and changes nothing |
| `GDPR_INACTIVE_ACCOUNT_DAYS` | 1095 (3 years) | Anonymize accounts with no recent activity |
| `GDPR_STALE_INVITE_DAYS` | 180 | Delete pending invites older than this |
| `GDPR_UNUSED_TOKEN_DAYS` | 365 | Delete personal access tokens with no recent use |
| `INGEST_WITHDRAWN_DOCUMENT_DAYS` | 365 | Purge bytes of ingest documents withdrawn longer than this |
| `GDPR_RETENTION_BATCH_SIZE` | 200 | Maximum rows per policy per run |
| `GDPR_RETENTION_DRY_RUN` | unset | `true` writes the log and changes no personal data |

Activity time is the last successful sign-in (`last_active_at`). Accounts that have never signed in since this field existed use `last_updated`, then `created`. A profile edit can refresh `last_updated`, so an account that is never used but is edited will not look inactive until the window passes after that edit.

Anonymization keeps the user row so city and inventory links stay valid. It clears name, picture, title, password, and two-factor secrets, sets the email to `anonymized+{userId}@anonymized.invalid`, and sets `anonymized_at`. Invite emails and an organization contact email that match the old address case-insensitively are rewritten to that same anonymized address. The account can no longer sign in.

Pending invites older than the invite window are deleted. Personal access tokens last used before the cutoff are deleted; never-used tokens are deleted only if their creation time is also before the cutoff.

For accounts, invites, and tokens, every candidate is written to `RetentionActionLog` in the same database transaction as the change: policy, action, subject, whether it was a dry run, and a small JSON detail object. The detail does not copy the person's email or any secret. A failed change rolls the log row back with it. The log is included in that person's DSAR when the subject is the user.

The same cron endpoint also calls `app/src/backend/ingest/document-retention.ts`. For eligible withdrawn `IngestDocument` rows it clears document and item data, clears the document S3 key, and stamps `bytesPurgedAt`, while retaining catalog rows. It deletes referenced S3 objects except Climate Advisor-owned `pdf-ocr/` objects. Its log uses subject type `ingest_document` and includes the S3 key and upload ids; these logs are not selected by the user-subject DSAR collector. S3 deletion is external to the database transaction and cannot be rolled back if a later database operation fails. The same enable, dry-run, and batch-size settings apply.

Consent rows are not deleted by these policies. They are the evidence of consent.

Each run processes at most the batch size per policy (and per invite table). The next night continues with whatever is still past the cutoff.

## What this does not do

- It does not decide a lawful basis. The inventory states the basis the product is built around (contract for the account, consent for analytics cookies, legal obligation for access and for keeping proof). Counsel should confirm that.
- It does not provide a complete account of processing outside this database (for example analytics, email delivery, or object storage). File bytes are not included in the export. Object-storage deletion is limited to the withdrawn-ingest-document policy described above; this is not a general cleanup of all files belonging to an account.
- It does not replace the existing immediate account-deletion endpoint.
- Consent history has no screen of its own. It is available from `GET /api/v1/user/consent`. The personal-data download is on Settings → Account → Your data.
