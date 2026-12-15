# HIAP Brazil v3 (scaffold)

Scaffold FastAPI service for Brazil v3 climate-action prioritization (CC-1023). It serves `POST /v1/prioritize`. Nothing calls it yet.

> **Scaffold only.** The methodology is pending approval by the Data team and C40. All rankings are fictitious mock data. Do not use them for decisions.

## Install and run

Needs Python 3.12+ and `uv`. Start the server from `hiap-brazilv3/`; it listens on port 8000.

```bash
cd hiap-brazilv3
uv sync
uv run python -m app.main
```

Smoke test with the only registered combination (`BR` / `ccc` / `v1`) and the required `meta.requestId`:

```bash
curl -X POST localhost:8000/v1/prioritize -H 'content-type: application/json' \
  -d '{"meta":{"requestId":"demo-1"},"requestData":{"region":"BR","methodology":"ccc","methodologyVersion":"v1","modality":"mitigation"}}'
```
