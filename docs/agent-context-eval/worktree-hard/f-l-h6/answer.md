## Findings

- **Unaffiliated reader:** A published inventory does not by itself grant Native Input Catalog access. Discovery requires an authenticated session and only returns entries whose catalog scope the caller can access. The service deliberately checks city and project together without an inventory ID, because `canAccessInventory` can admit readers through the public-inventory path. The fixture explicitly tests that the outsider sees no entries and cannot read a row even while the inventory is public.
- **Member of the city:** A city collaborator can discover and read active entries scoped to that city, including entries created by another user. Creator identity does not grant lasting access: the fixture denies a former creator who no longer has access, while allowing a colleague with current city access.
- **Member through a project:** A project member can discover and read entries scoped to their project. A member of a different project cannot read those entries, even when the city name is the same. Organization admins have access across the fixture’s two projects; project admins are limited to their respective project.

**Request identity and scope:** Both discovery and selected reads require `session.user.id`. If the request includes `userId`, it must match the authenticated session; discovery returns Forbidden on mismatch, while selected read returns the same unavailable result used for inaccessible or missing entries. Discovery applies request filters for city, project, organization, and inventory, then checks the row’s actual scope. The filter rejects disagreements between request and entry when both values exist; permission checks then authorize the entry’s stored scope.

**Read versus mutate:** Discovery and selected reads filter out inactive catalog entries; selected reads also require a registered capability, a source adapter, authorization, and readiness. Registration, withdrawal, and superseding are separate internal service routes guarded by the service-name/key check. Registration validates required fields and scope, and sets entries active. Withdrawal changes availability to withdrawn; superseding requires the current entry to be active. These are service-authenticated operations, distinct from caller-authorized listing and reading.

## Fixtures and regression matrix

The main fixture is [native-input-catalog-city-project-access.jest.ts]([local path]/app/tests/native-input-catalog-city-project-access.jest.ts). Its role matrix covers city collaborator, same-project and different-project admins, organization admin, creator with and without access, and outsider. It also checks discovery and selected reads, public-inventory exclusion, row/request scope mismatches, and inconsistent stored city/project/inventory relationships. Capability-service tests separately exercise discovery/read behavior; service lifecycle tests cover registration, withdrawal, and superseding.

A minimal regression matrix should assert:

| Case | Expected discovery/read result |
|---|---|
| Unaffiliated user; inventory is public; otherwise valid city/project row | Denied / omitted |
| City member; matching city and project; active row | Allowed |
| Project member; matching project; active row | Allowed |
| Member of another project; same city name but different project | Denied / omitted |
| Authorized user; request city or project conflicts with stored row scope | Denied / omitted |
| Authorized user; stored row’s project disagrees with the project belonging to its city | Denied / omitted |
| Authorized user; row is withdrawn or superseded | Denied / omitted |

The fixture directly verifies the public outsider case, project separation, and stored project/city mismatch. Inactive-row behavior is explicit in the capability service; the minimal regression should verify it through both discovery and selected read.

## Audit record

- Initial Git HEAD: `c79b92069e47ea5a0127f62b72710441a1433b9d`.
- Initial `git status --short`: empty.
- Opened local instruction file: `app/AGENTS.md`.
- Commands used: `git rev-parse HEAD`, `git status --short`, `rg --files` for catalog/instruction files, targeted `rg -n` searches, and PowerShell `Get-Content` reads of the service and fixture. No tests were run. No files were edited; no service or remote was contacted.
