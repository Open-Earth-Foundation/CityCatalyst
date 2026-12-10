# Runbook: import stuck in `importing` (CC-1201)

## Symptom

A new screen or bulk import for an inventory is rejected (`import_in_progress` / "Another import is already processing for this inventory"), and the inventory has an `ImportedInventoryFile` row in status `importing` that does not finish.

## Cause

Screen approval reserves the inventory by moving the file to `importing`; bulk auto-import creates its file record in that status under the same inventory lock. If the server process stops mid-import (crash, redeploy, instance replacement), or the final `failed` update cannot be written, nothing moves the row out of `importing`. There is no automatic lease or expiry. This was recorded as an accepted limitation of CC-1201 (decision: David, 2026-11-03). This runbook concerns the legacy `ImportedInventoryFile` flow, not leases or review locks in other ingestion pipelines.

## Before changing anything

1. Confirm the import is really abandoned: no app instance is still running that import, and the row's `last_updated` is older than the longest normal import (check recent completed imports for the inventory; use at least 30 minutes).
2. Inspect the row:

```sql
SELECT id, inventory_id, import_status, last_updated, error_log,
       review_history IS NOT NULL AS has_history
FROM "ImportedInventoryFile"
WHERE inventory_id = '<inventory-id>' AND import_status = 'importing';
```

3. If `has_history` is true, the reviewed import already committed: inventory writes, history and `completed` status are finalized in one transaction. An `importing` row with history therefore indicates an inconsistent status requiring investigation. Do not mark it failed; set it to `completed` only after confirming the committed result for that file, and ask the CC-1201 owner first. A null history alone does not prove that no data committed: bulk auto-import does not write review history. Check `completed_at`, `processed_row_count`, `validation_results` (including `importSummary`) and the inventory data before recovery.

## Recovery

Mark only the stuck row as failed (this keeps the record and its error, as the retry contract requires):

```sql
UPDATE "ImportedInventoryFile"
SET import_status = 'failed',
    error_log = concat_ws(E'\n', NULLIF(error_log, ''),
      'Marked failed by operator: import interrupted while importing (CC-1201 runbook)'),
    last_updated = NOW()
WHERE id = '<imported-file-id>'
  AND import_status = 'importing'
  AND review_history IS NULL;
```

Do not touch `review_history`; a database trigger rejects changes to a non-null value. Run in a transaction and check that exactly one row was updated.

## After recovery

For a screen import that failed after approval, the user must upload the file again and review the row decisions again. The failed record is not re-approved and decisions are not inherited. For a bulk import, inspect the separate bulk job/item status before resubmitting through the bulk flow; this SQL repairs only the blocking `ImportedInventoryFile` row. Record the action in the incident or ticket.

## Implementation references

- `app/src/app/api/v1/city/[city]/inventory/[inventory]/import/approve/route.ts`: inventory reservation, attempt guard, atomic reviewed completion and failure handling.
- `app/src/backend/InventoryFileAutoImportService.ts`: bulk reservation and atomic inventory/status completion without review history.
- `app/migrations/20261103000000-add-import-review-history.cjs`: write-once history trigger.
