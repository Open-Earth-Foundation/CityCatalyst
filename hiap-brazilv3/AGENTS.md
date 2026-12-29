# agents.md (hiap-brazilv3)

Base rules: follow [`../hiap-meed/AGENTS.md`](../hiap-meed/AGENTS.md) (absolute imports, docstrings, logging, type hints, block comments, no dead code, `pytest`, `uv`).

Differences in this service:

- `app/api/` dispatches through `app/registry.py`. Only the registry connects a region to a methodology version. Neither side imports the other.
- `app/regions/<REGION>/` supplies data and configuration. To reuse a methodology in a new region, add the region and register it.
- `app/methodologies/<name>/<version>/` defines the expected inputs, formulas and step order. Changes to formulas or step order require a new version.
- Limit `app/shared/` to weight validation, weighted sum and deterministic ranking. Keep this copy of MEED's scoring code local until both services can use a shared package with common contracts.
- The methodology is a **scaffold**. Do not invent methodology, formulas, weights or data sources. Stubs return fictitious mock data, and `/v1/prioritize` responses must keep `meta.mock: true` and `meta.methodologyStatus: "scaffold"` until a methodology is approved.
- No LLM, MLflow or report code here.
- Public API fields are camelCase (`methodologyVersion`, `requestId`), like HIAP-MEED.
