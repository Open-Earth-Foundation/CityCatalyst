Initial Git HEAD was `9ed0503b4b53bc6f124b5c9f94b84c9fe69f863b`. The isolated worktree was `[local path]/`.

**Shortest local check**, from the repository root with PyYAML available:

```powershell
python .github/scripts/test_cc_ca_deployment.py
```

I ran `py -3.12 -B .github/scripts/test_cc_ca_deployment.py` because the default Python lacked PyYAML. It returned `OK` in 0.083 seconds. The one test iterates over dev, test, and prod. [Deployment contract test]([local path]/.github/scripts/test_cc_ca_deployment.py:36)

| Environment | Web → Climate Advisor (`CA_BASE_URL`) | Climate Advisor → web (`CC_BASE_URL`, matching web `HOST`) |
|---|---|---|
| Dev | `http://climate-advisor-service-dev` | `https://citycatalyst.openearth.dev` |
| Test | `http://climate-advisor-service-test` | `https://citycatalyst-test.openearth.dev` |
| Prod | `http://climate-advisor-service-prod` | `https://citycatalyst.io` |

The web server reads `CA_BASE_URL` when building Climate Advisor requests. Dev and prod apply the same web manifest, which defaults to dev. The prod tag workflow overrides both `CA_BASE_URL` and `HOST`. Test applies its own manifest. Each Climate Advisor workflow applies its environment’s Service and Deployment and sets the corresponding `CC_BASE_URL`. All three Services route TCP port 80 to container port 8080. [Web client]([local path]/app/src/backend/chat/climate-advisor.ts:83) · [Shared web manifest]([local path]/k8s/cc-web-deploy.yml:41) · [Test web manifest]([local path]/k8s/test/cc-test-web-deploy.yml:34) · [Prod override]([local path]/.github/workflows/web-tag.yml:310) · [Climate Advisor manifests]([local path]/climate-advisor/k8s)

- **Automated offline.** The PR workflow runs the static test on relevant manifest, workflow, and test changes. The test applies literal `kubectl set env` overrides in memory and checks the web URL hostname against the Service name, the Service selector against pod labels, the TCP port mapping, `CC_BASE_URL` against `HOST`, the shared secret reference names, and deployment workflow path filters. A separate CI auth contract exercises the Climate Advisor client against a CI-started web app. [Deployment CI]([local path]/.github/workflows/cc-ca-deployment-contract.yml) · [Auth CI]([local path]/.github/workflows/cc-ca-auth-contract.yml:118)
- **Cluster-dependent.** Dev, test, and prod post-deploy jobs create a smoke fixture, wait for the Climate Advisor rollout, and run a check from a deployed Advisor pod. That check exercises **Advisor → web** token exchange, JWT claims, and the expected Stationary Energy capability. **Web → Advisor** DNS resolution, Service routing, and a real request from the web pod require separate live verification. Actual injected values and deployed health also remain unverified. [Post-deploy smoke]([local path]/.github/scripts/cc-ca-post-deploy-smoke.sh:15) · [Smoke assertions]([local path]/climate-advisor/service/scripts/smoke_cc_contract.py:61)

I followed the `AGENTS.md` instructions supplied in the request. The worktree search found no `AGENTS.md` file to read. The working tree stayed clean. No files were changed, no secret values were read, and no cluster or production endpoint was contacted.
