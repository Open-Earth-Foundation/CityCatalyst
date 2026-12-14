# CRVA mock

A FastAPI mock of the CRVA (climate risk and vulnerability assessment) service contract. The front end for "Work with Clima" (Plan > Risk Assessment) codes against it today. The real service replaces it later, with no front-end change.

It serves fixtures from memory. There is no database, no real extraction and no real auth. It runs locally and on the dev cluster (see Deploy).

The full contract (endpoints, ownership, shapes, open questions) is in [`docs/CrvaServiceContract.md`](../docs/CrvaServiceContract.md). The machine-readable form is [`openapi.json`](./openapi.json).

## Install and run

```bash
cd crva
uv sync --dev
uv run uvicorn app.main:app --port 8082
```

Check it with `curl http://127.0.0.1:8082/health`. The port is 8082 so it does not clash with Climate Advisor on 8081.

## Scenarios and settings

Pick a scenario per request with the `X-Mock-Scenario` header, or for the whole process with `CRVA_MOCK_SCENARIO`. The default is `happy`.

| Scenario      | Behaviour                                                                                                           |
| ------------- | ------------------------------------------------------------------------------------------------------------------- |
| `happy`       | Runs go `queued`, `running`, `completed`.                                                                           |
| `slow`        | Latency and run steps are 5 times longer (a run takes about 30 s).                                                  |
| `failed`      | Extraction runs end `failed` with an error message.                                                                 |
| `no_evidence` | Extraction returns no observations and lists every field as missing. Suggestions come back with `noEvidence: true`. |

| Env var                  | Effect                                                     | Default |
| ------------------------ | ---------------------------------------------------------- | ------- |
| `CRVA_MOCK_SCENARIO`     | Scenario when no header is sent.                           | `happy` |
| `CRVA_MOCK_LATENCY`      | Set to `0` to turn off the 150-400 ms delay on every call. | on      |
| `CRVA_MOCK_STEP_SECONDS` | Seconds per run step.                                      | `2`     |
| `CRVA_MOCK_ALLOW_RESET`  | Set to `1` to turn on `POST /mock/reset` (else `404`).     | off     |

Through the app proxy, the `X-Mock-Scenario` header reaches the mock only when the app sets `CRVA_FORWARD_MOCK_SCENARIO=1` (local dev and the dev deploy).

State lives in process memory. Restart the server to clear it, or start it with `CRVA_MOCK_ALLOW_RESET=1` locally and call `POST /mock/reset`. The reset route is off on dev and is not part of the contract; on dev, `kubectl rollout restart deployment crva-mock-dev` clears the state.

Every contract route needs an `Authorization: Bearer <any token>` header (else `401`) and an `X-City-Id` header (else `422`). `/health` and `/mock/reset` need neither. A CRVA, document or run that belongs to another city returns `404`. This is mock behaviour: the real service verifies a CRVA token and takes the city and role from it (see Auth in the contract doc).

## Fixtures

The committed fixtures are for Riverton, the prototype's fictional demo city. They are in `app/mock/fixtures/riverton/`; `app/mock/fixtures/README.md` says where each file comes from.

Buenos Aires and Seattle results are optional and stay local. Make one from a `crva-eval` run:

```bash
uv run python scripts/convert_eval_run.py <path>/run-1.json buenos_aires   # or: seattle
```

It writes to `app/mock/fixtures/local/`, which is gitignored. An upload whose file name contains "buenos aires" or "seattle" then gets that result. Do not commit gold answer keys, PDFs or eval reports.

## Regenerate the contract

Change the Pydantic models in `app/contract/`, then regenerate both generated files and commit them with the change:

```bash
uv run python scripts/export_openapi.py        # writes crva/openapi.json
cd ../app && npm run crva:types                # writes app/src/backend/crva/contract.ts
```

`npm run crva:types` needs network: it runs a pinned `npx openapi-typescript`. A test fails when `openapi.json` is stale.

## Point the app at the mock

In `app/.env`:

```bash
CRVA_API_URL=http://localhost:8082
NEXT_PUBLIC_FEATURE_FLAGS="<your existing flags>,CRVA_SERVICE"
CC_SERVICE_API_KEY=<any local value>
CRVA_FORWARD_MOCK_SCENARIO=1   # optional: pass X-Mock-Scenario through
```

The proxy issues its upstream token with the Climate Advisor helper, which also reads `HOST` (the app's own URL) and `VERIFICATION_TOKEN_SECRET`. Both are already set in `app/env.example`; keep them set. Without `CC_SERVICE_API_KEY` every CRVA call returns a `500`.

The browser then calls `/api/v1/city/{cityId}/crva/...` and the app forwards it to the mock. With the flag off the route returns `404`. See the contract doc for how the proxy works.

## Tests

```bash
uv run pytest -q                        # everything, in-process
uv run pytest -m contract               # the contract suite only
```

The contract suite can call a running server instead. Use `127.0.0.1`, not `localhost`, which is slow on Windows, and start the server with `CRVA_MOCK_LATENCY=0`:

```bash
CRVA_MOCK_LATENCY=0 uv run uvicorn app.main:app --port 8082
CRVA_CONTRACT_BASE_URL=http://127.0.0.1:8082 uv run pytest -m contract
```

Point `CRVA_CONTRACT_BASE_URL` at the real service later to check it against the same contract. The app's proxy tests are `app/tests/api/crva-proxy.jest.ts` and `app/tests/crva-contract-types.jest.ts`.

## Deploy

`.github/workflows/crva-develop.yml` runs Black and the tests on every PR that touches `crva/`. A push to `develop` also builds `crva/Dockerfile`, pushes `ghcr.io/open-earth-foundation/citycatalyst-crva-mock:dev` and applies `crva/k8s/` to the dev cluster. The service is `crva-mock-service-dev` (port 80), with one replica, since state lives in process memory. A restart clears it.

The dev web app reaches it through `CRVA_API_URL=http://crva-mock-service-dev` and the `CRVA_SERVICE` feature flag, and forwards `X-Mock-Scenario` with `CRVA_FORWARD_MOCK_SCENARIO=1`, all set in the `kubectl set env` step of `.github/workflows/web-develop.yml`. They are not in `k8s/cc-web-deploy.yml`, because the production workflow applies that manifest too. There is no test or production deploy.
