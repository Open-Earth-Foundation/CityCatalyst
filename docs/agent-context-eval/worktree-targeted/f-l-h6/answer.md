**Initial Git HEAD:** `8896113ba44744e37dc059c31f610486f0237b84`

I read `app/AGENTS.md` and `climate-advisor/AGENTS.md`. The latter governs the Climate Advisor integration; the app instructions cover the Core service. `climate-advisor/service/AGENTS.md` does not exist.

**Intended access behavior**

- **Unaffiliated reader:** A published inventory’s catalog entry may be listed and read if Core’s authorization for the public inventory permits it. The reader does not gain access to private city or project rows through that public entry.
- **Member of the inventory’s city:** The member may discover and read entries whose city/inventory scope matches that city, provided the city access check succeeds.
- **Member with project access:** The member may discover and read entries in an accessible project, subject to consistency between the row’s city and project and the request’s scope. A project-scoped row is not authorized solely because the caller supplied that project ID.

Discovery and reads are separate authorization steps: listing returns only safe catalog metadata after scope authorization; each read re-fetches the catalog entry, requires it to be active, checks authorization again, resolves a registered capability, and invokes its source adapter. Mutations use separate service-authenticated Core routes. The Climate Advisor does not mutate catalog state.

**Code path**

Climate Advisor captures authenticated identity from the validated Core request in `streaming_context.py` (`native_input_catalog_request`), then passes the user, thread, city, inventory, project, and organization context through the agent service. Discovery sends that captured context and the request token to Core; optional inventory overrides are UUID-validated, apply only to that call, and clear the chat city/project/organization scope so Core can re-authorize the selected inventory. Reads build a constrained capability-specific payload from captured or overridden inventory scope, then call Core. Thus the model’s catalog/capability pair is input to a fresh Core authorization check, not an authorization grant.

Core authorization and filtering are in `app/src/backend/NativeInputCatalogCapabilityService.ts`: candidate scope conditions restrict discovery; city/inventory resolution checks the requested city against the inventory, checks row city against inventory city, and rejects row/request project mismatches against the city’s actual project. The resulting scope is checked against session city/project access. Reads additionally reject missing or non-active entries before dispatching to an approved adapter. Registration, withdrawal, and superseding are in `app/src/backend/NativeInputCatalogService.ts`; the internal routes require service-name/key authentication. These are mutation controls for trusted services, not reader/member permissions.

**Fixtures and regression coverage**

`app/tests/native-input-catalog-city-project-access.jest.ts` contains the relevant persisted fixtures and access cases: city/project setup, a row whose project disagrees with its city, city/project mismatches, legacy rows missing project IDs, and discover/read scenarios. `app/tests/native-input-catalog-capability-service.jest.ts` separately covers inactive/withdrawn rows and revalidation on read. Climate Advisor tool tests cover scoped overrides and forwarding to Core, including UUID rejection and stale catalog/capability pairs.

Minimal regression matrix:

| Request identity | Catalog row scope/state | Discover/list | Read |
|---|---|---|---|
| Unaffiliated | Public published inventory, active | Only public-safe entry visible | Capability readable only if public inventory authorization allows |
| Unaffiliated | Private city/project row | Not listed | Denied/unavailable |
| City member A | City A, project consistent with A | Listed | Read succeeds |
| City member A | City B or row city A with project B | Not listed | Denied/unavailable |
| Project member P | City/project in P | Listed | Read succeeds |
| Project member P | City’s actual project Q, or requested city/project mismatch | Not listed | Denied/unavailable |
| Otherwise authorized member | Inactive, superseded, or withdrawn entry | Not listed as active | Denied/unavailable |

One scope clarification: the visible code and fixtures establish city/project authorization and active-state checks. I did not find evidence in the inspected excerpts proving that “published inventory” is a distinct catalog availability state; the model’s availability values are active, superseded, and withdrawn. Public inventory access should therefore be understood as dependent on the inventory/session authorization path, not as a separate published flag verified here.

**Tests:** I did not run tests; this was a source-only audit, and the task did not request execution. No files were edited.
