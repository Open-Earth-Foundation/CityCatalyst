Initial Git HEAD `c79b92069e47ea5a0127f62b72710441a1433b9d`  
Isolated worktree `[local path]/`

### Shortest local check

From the worktree root, with PyYAML available:

```powershell
python .github/scripts/test_cc_ca_deployment.py
```

I ran `python -B .github/scripts/test_cc_ca_deployment.py`. It stopped at `ModuleNotFoundError: No module named 'yaml'`, so the assertions did not run. CI installs `PyYAML==6.0.3` before running the same script. The configuration below comes from reading the checked-in files. [Contract test]([local path]/.github/scripts/test_cc_ca_deployment.py:38) · [CI workflow]([local path]/.github/workflows/cc-ca-deployment-contract.yml)

### Endpoint configuration

The web server builds Climate Advisor request URLs from `CA_BASE_URL`. Each deploy workflow applies the web manifest and sets the effective value with `kubectl set env`. Climate Advisor calls back to web using `CC_BASE_URL`, which matches the web deployment’s `HOST`. [Web URL builder]([local path]/app/src/backend/chat/climate-advisor.ts:83) · [Climate Advisor settings]([local path]/climate-advisor/service/app/config/settings.py:586)

| Environment | Effective web `CA_BASE_URL` | Climate Advisor `CC_BASE_URL` and web `HOST` | Workflow definitions |
|---|---|---|---|
| Dev | `http://climate-advisor-service-dev` | `https://citycatalyst.openearth.dev` | [Web]([local path]/.github/workflows/web-develop.yml:555) · [Climate Advisor]([local path]/.github/workflows/climate-advisor-develop.yml:220) |
| Test | `http://climate-advisor-service-test` | `https://citycatalyst-test.openearth.dev` | [Web]([local path]/.github/workflows/web-test.yml:333) · [Climate Advisor]([local path]/.github/workflows/climate-advisor-test.yml:221) |
| Prod | `http://climate-advisor-service-prod` | `https://citycatalyst.io` | [Web]([local path]/.github/workflows/web-tag.yml:310) · [Climate Advisor]([local path]/.github/workflows/climate-advisor-tag.yml:235) |

Dev and prod share `k8s/cc-web-deploy.yml`, which contains the **dev** endpoint. The tag workflow’s override supplies the prod endpoint. Test has its own manifest. Each Climate Advisor Service selects its environment’s deployment pods in `default` and maps TCP `80` to container port `8080`. For local development, the web example uses `localhost:8081` and Compose publishes `8081:8080`. [Shared web manifest]([local path]/k8s/cc-web-deploy.yml:53) · [Test web manifest]([local path]/k8s/test/cc-test-web-deploy.yml:52) · [Dev Service]([local path]/climate-advisor/k8s/service-dev.yml) · [Test Service]([local path]/climate-advisor/k8s/service-test.yml) · [Prod Service]([local path]/climate-advisor/k8s/service-prod.yml) · [Local web example]([local path]/app/env.example:67) · [Compose]([local path]/climate-advisor/docker-compose.yml:47)

### Automated checks and live outcomes

- **Static PR check.** The script applies literal workflow overrides on top of the manifests and checks Service hostname, selector and pod labels, TCP port mapping, callback URL equality, shared secret **references**, and coverage by deployment workflow path filters where those filters exist. A separate CI auth contract runs the Climate Advisor client against a loopback web app with a seeded Postgres fixture. [Static assertions]([local path]/.github/scripts/test_cc_ca_deployment.py:38) · [Auth CI]([local path]/.github/workflows/cc-ca-auth-contract.yml)
- **Live cluster.** Effective pod environment, web-to-Climate Advisor DNS and HTTP reachability, ready Service endpoints, and deployed credential compatibility depend on the cluster. The automated post-deploy smoke seeds a fixture, waits for the Climate Advisor rollout, and runs token refresh and a capability call from a deployed Climate Advisor pod back to web. That smoke exercises the callback direction. A web-originated request through `CA_BASE_URL` would verify the forward direction. No live outcomes were observed. [Post-deploy smoke]([local path]/.github/scripts/cc-ca-post-deploy-smoke.sh) · [Smoke client]([local path]/climate-advisor/service/scripts/smoke_cc_contract.py:87)

I followed the `AGENTS.md` instructions supplied in the request and explicitly read excerpts from [app/AGENTS.md]([local path]/app/AGENTS.md) and [climate-advisor/AGENTS.md]([local path]/climate-advisor/AGENTS.md:251). Final `git rev-parse HEAD` returned the initial SHA, and `git status --porcelain` was empty. No files were changed, no secret values were accessed, and no push, deploy, cluster call, or production request was made.
