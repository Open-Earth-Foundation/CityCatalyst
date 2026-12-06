The repository configures dev, test, and prod to use separate Climate Advisor Services. The shortest local check is `python .github/scripts/test_cc_ca_deployment.py` from the repository root with PyYAML available.

| Environment | Web → Climate Advisor (`CA_BASE_URL`) | Climate Advisor → CityCatalyst (`CC_BASE_URL`, matching web `HOST`) |
|---|---|---|
| Dev | `http://climate-advisor-service-dev` | `https://citycatalyst.openearth.dev` |
| Test | `http://climate-advisor-service-test` | `https://citycatalyst-test.openearth.dev` |
| Prod | `http://climate-advisor-service-prod` | `https://citycatalyst.io` |

The web chat backend builds its server-side requests from `CA_BASE_URL`. Dev and prod share `k8s/cc-web-deploy.yml`, whose default points to dev. Test uses `k8s/test/cc-test-web-deploy.yml`. The `web-develop`, `web-test`, and `web-tag` workflows set the environment-specific `CA_BASE_URL` and `HOST` using `kubectl set env`. In particular, prod gets its endpoint from the tag workflow override. Each Climate Advisor Service selects its matching pods and maps TCP port 80 to container port 8080. The parallel Climate Advisor workflows set `CC_BASE_URL` and wire `CC_API_KEY` to the same GitHub secret reference used for web’s `CC_SERVICE_API_KEY`.

- **Automated static check.** The deployment-contract PR workflow runs the Python script on relevant manifest and workflow changes. It applies the literal deployment overrides and checks the Service hostname, selector and port wiring, callback URL agreement, shared secret references, and workflow path filters for the files it checks.
- **Automated integration check.** The auth-contract workflow runs the Climate Advisor client against a CI-local CityCatalyst app with a seeded database. It covers token refresh, capability lookup, wrong-key rejection, and rejection of token reuse across users.
- **Live-cluster verification.** The web and Climate Advisor deployment workflows run a post-deploy smoke check from a deployed Climate Advisor pod. It verifies the **Climate Advisor → CityCatalyst** token and capabilities calls with a seeded fixture. Actual web-pod DNS resolution, ready Service endpoints, and successful **web → Climate Advisor** requests require live verification in each environment.

Initial HEAD was `8896113ba44744e37dc059c31f610486f0237b84`. I attempted the static check with `python -B .github/scripts/test_cc_ca_deployment.py`. It exited before running assertions because PyYAML was missing. The worktree was clean before and after the audit. I made no network calls or installs and explicitly read `app/AGENTS.md` and `climate-advisor/AGENTS.md`.
