# global-api: domain notes

- Read-only service that serves curated third-party climate datasets (`modelled.*`) to CityCatalyst and HIAP.
- New endpoints: URLs name resources. Path parameters identify a resource; query parameters filter or shape it (year, calculation mode). A missing resource or missing data is 404, not 200 with null; an invalid parameter is 400. Legacy routes change only when touched.
- `/api/v0` and `/api/v1` are frozen for existing consumers. `/api/v2` is a whole-contract generation in which every value carries its unit, calculation context (GWP, time horizon), provenance and, when absent, a notation key.
- Every `modelled.*` data table is traceable to a dataset release through a `release_id` foreign key and is timestamped from its first migration. Reference tables (GPC sectors, methodologies, GWP) are exempt from `release_id`, not from timestamps.
- Pipeline upserts set `updated_at = NOW()` explicitly and never touch `created_at`; no triggers manage them.
- Schema changes are additive. A rename goes add, copy, switch, drop; a drop needs sign-off because Metabase reads these columns too.
- Model variable dimensions such as gas as rows, not columns. Use explicit status columns, not nullable timestamps as flags.
