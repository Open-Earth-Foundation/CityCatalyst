The intended catalog behavior is **city/project access, even when the underlying inventory is publicly published**. An unaffiliated reader does not gain catalog access through the public inventory. A city collaborator can discover and read its catalog inputs; an administrator of the exact project can do so as well. A project administrator for a sibling project cannot. Organization and system administrators also qualify under the documented permission rules. [Catalog access contract]([local path]/docs/NativeInputCatalog.md:140)

The code requires a session user for discovery and selected reads, and rejects a request whose explicit `userId` differs from that identity. Catalog creator identity is not the access boundary. The scope authorization resolves the city and its project, checks consistency against the row and request, then calls the permission service with city and project rather than inventory. That avoids the public-inventory permission path. [Capability service]([local path]/app/src/backend/NativeInputCatalogCapabilityService.ts:282)

Discovery selects active candidates and filters them through authorization. A selected read checks that the row is active and authorized; unavailable rows are represented by the same `capability_unavailable` response. Registration, withdrawal and supersession are separate service operations; the service request guard requires service authentication. I did not trace all callers of those mutation operations, so I cannot assert their complete end-to-end authorization flow. [Capability service]([local path]/app/src/backend/NativeInputCatalogCapabilityService.ts:571), [catalog service]([local path]/app/src/backend/NativeInputCatalogService.ts:120)

The local fixture suite covers role membership, public inventory versus catalog access, mismatched stored and requested scope, legacy missing project IDs, discovery, and indistinguishable unauthorized/missing reads. [City/project access fixtures]([local path]/app/tests/native-input-catalog-city-project-access.jest.ts:277)

A minimal regression matrix should check:

| Case | Discovery | Selected read |
|---|---|---|
| Unaffiliated reader, public published inventory | Omitted | Unavailable |
| City collaborator, matching city/project | Included | Allowed |
| Exact-project administrator | Included | Allowed |
| Sibling-project administrator or mismatched requested/stored city or project | Omitted | Unavailable |
| Authorized member, withdrawn or superseded input | Omitted | Unavailable |

Initial HEAD was `9ed0503b4b53bc6f124b5c9f94b84c9fe69f863b`; `git status --short` returned no entries. I ran local `git status`, `git rev-parse`, and `rg` searches only; I did not run tests. The supplied AGENTS.md instructions were provided in the prompt; no local instruction file was explicitly opened. This is a partial source audit: route identity construction, underlying permission implementation, mutation callers, and inactive-row fixture coverage remain unverified.
