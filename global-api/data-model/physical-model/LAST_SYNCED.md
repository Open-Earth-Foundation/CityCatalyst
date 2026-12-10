# LAST_SYNCED

Historical generation metadata for the checked-in schema snapshot, not a live database synchronization record. The date and revision below are preserved; later migrations exist in `global-api/migrations/versions/` (for example, `c9a4e21bd301` follows `b7c2d9e4a1f0`).

The artifacts already include `action_policy_signals.match_type` and `match_reason` from the later `a7c4e91b3d05` migration while omitting other newer tables. These recorded values do not identify their exact contents.

| Field | Value |
|---|---|
| Generated at | 2026-04-14 07:56 UTC |
| Alembic revision | `b7c2d9e4a1f0` |
| Regenerate (from `global-api/`) | `python scripts/generate_schema.py` |

The generator reconstructs schema documentation from migration files without connecting to a live database. Its reconstruction is partial (for example, column drops and alterations are ignored); regenerated files are not proof of the deployed schema. Regeneration rewrites `schema.dbml`, `schema.md`, and this metadata file.
