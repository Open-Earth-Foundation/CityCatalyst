# Native input catalog reconciliation validation

This harness runs the reconciliation scanner against an isolated Postgres database created from the app's real migrations. The supplied Compose configuration connects only to its disposable `db` service, with fixture credentials. Running the TypeScript scripts directly uses the database environment variables supplied by the caller.

The fixture set is intentionally small:

- two GHGI imported files;
- one matching active catalog registration;
- one catalog registration with no producer source, to exercise `dangling`;
- one missing registration, to exercise `missing`;
- a database role used by the scanner with `SELECT` privileges only.

Run from this directory:

```sh
docker compose up --build --abort-on-container-exit --exit-code-from dry-run dry-run
```

The scanner defaults to a page size of two and a maximum of ten pages per stream; override these with `RECONCILIATION_PAGE_SIZE` and `RECONCILIATION_MAX_PAGES`. It prints the JSON report and writes it to `/tmp/reconciliation-dry-run-report.json` inside the container. A non-zero exit code indicates an incomplete scan, a failed read-only assertion, or another execution error. The dry-run checks that its role cannot insert, update, or delete catalog rows; fixture setup grants only table `SELECT` access.

The isolated apply/rollback validation is explicit and separate:

```sh
docker compose up --build --abort-on-container-exit --exit-code-from apply-and-rollback apply-and-rollback
```

It uses a role with `INSERT` and `UPDATE` access only to the catalog, asserts that the role cannot delete catalog rows or insert/update/delete `ImportedInventoryFile` rows, verifies exactly one repair in a complete scan, and removes only that fixture-created catalog row with the admin role. It then verifies that two source rows remain and that no catalog row remains for the repaired source ID; it does not compare source row contents. The JSON result is printed and written to `/tmp/reconciliation-apply-rollback-report.json` inside the container.

After either run, remove the disposable containers before starting a fresh validation:

```sh
docker compose down --remove-orphans
```

## Public GitHub Actions sandbox

The repository also contains a manual public workflow at `.github/workflows/native-input-catalog-reconciliation-sandbox.yml`. It runs the disposable dry-run first, publishes the aggregate report and JSON artifact, then runs the disposable apply/rollback check. It has no secrets, no production endpoint, and no production database credentials.

The workflow is intentionally limited to sandbox validation. A future production workflow must be separate, use a protected GitHub Environment, and require human approval before receiving any environment secret or running `apply`.
