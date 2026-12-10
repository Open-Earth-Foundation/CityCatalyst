# Service Architecture

This document describes how `hiap-meed` fits into the current caller setup and how prioritization and output-plan report requests flow through the service.

---

## System overview

Prioritization:

```mermaid
graph TD
    FE["CityCatalyst backend / external caller"]
    Request["PrioritizerApiRequest"]
    Router["POST /v1/prioritize"]
    Orch["run_prioritization()"]
    Fetch["Fetch required source data through data clients"]
    Sources["Global API and private S3 legal CSV"]
    Inputs["Validated city/action/legal/policy/feasibility inputs"]
    HF["Hard Filter"]
    Impact["Impact block"]
    Align["Alignment block"]
    Feas["Feasibility block"]
    WS["Weighted Sum"]
    Response["PrioritizerApiResponse returned to caller"]

    FE --> Request
    Request --> Router
    Router --> Orch
    Orch --> Fetch
    Fetch --> Sources
    Sources --> Inputs
    Inputs --> HF
    HF --> Impact
    HF --> Align
    HF --> Feas
    Impact --> WS
    Align --> WS
    Feas --> WS
    WS --> Response
```

Output-plan report:

```mermaid
graph TD
    FE["CityCatalyst backend / external caller"]
    Request["CityActionReportApiRequest"]
    Snapshot["Prioritization snapshot in request"]
    Router["POST /v1/reports/output-plan"]
    Validate["Validate selected locode and actionId against snapshot"]
    Fetch["Fetch additional source data through data clients"]
    Sources["Global API and private S3 legal CSV"]
    Context["ReportContext enrichment"]
    Queue["Per-pod report slots (3)"]
    ChapterInputs["English per-chapter input builder"]
    LLM["8 concurrent English chapter calls"]
    Translate["Batched translation if non-English requested"]
    Response["CityActionReportApiResponse returned to caller"]

    FE --> Request
    Request --> Snapshot
    Request --> Router
    Router --> Queue
    Queue --> Validate
    Snapshot --> Validate
    Validate --> Fetch
    Fetch --> Sources
    Sources --> Context
    Context --> ChapterInputs
    ChapterInputs --> LLM
    LLM --> Translate
    Translate --> Response
```

---

## Concurrency model

The `/v1/prioritize` and `/v1/reports/output-plan` routes are **synchronous** FastAPI routes (`def`, not `async def`). FastAPI automatically offloads sync routes to a threadpool worker, so the event loop thread remains free to accept and dispatch other requests.

Output-plan requests use a per-process asynchronous bounded semaphore before enrichment or LLM work. Each pod admits three active report requests by default (`OUTPUT_PLAN_MAX_CONCURRENT_REPORTS=3`); additional callers wait up to `OUTPUT_PLAN_QUEUE_TIMEOUT_SECONDS=120` without occupying FastAPI thread-pool workers or creating chapter workers, then receive HTTP `429`. Every admitted production report runs its eight isolated English chapter calls through an eight-worker pool, assembles and validates the canonical report, and runs a batched translation stage only when non-English target languages are requested. Chapter language validation and translation validation can retry, so these are logical stages rather than an exact provider-call count. `debugContextOnly=true` still enriches context but skips all report LLM calls. Each pod owns its semaphore, so multiple Kubernetes replicas increase throughput independently.

This is the right choice as long as the orchestrator, report context enrichment, and data clients are synchronous. If the data clients are later replaced with async counterparts (e.g. `httpx.AsyncClient`), the orchestrator, report path, and routes should be converted to `async def` / `await` end-to-end.

---

## Data client layer (current state)

| Client                    | Method                                | Status                                                                                  | Target upstream |
| ------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------- | --------------- |
| City data client          | `get_city(locode)`                    | Mock/API switch (`HIAP_MEED_CITY_DATA_SOURCE`); `mock` is file-backed, `api` performs synchronous HTTP GET `/api/v0/city_attributes/{locode}` against the shared `CCGLOBAL_API_BASE_URL` (default `https://ccglobal.openearth.dev` locally; overridden in Kubernetes deployment manifests per environment) | configurable city attributes API host |
| Action pathways data client | `list_actions()`                      | Mock/API switch (`HIAP_MEED_ACTION_PATHWAYS_DATA_SOURCE`); `api` performs synchronous HTTP GET `/api/v1/action-pathways?lang=all` and returns the full upstream catalog, multilingual text maps, and fetch metadata; `mock` is file-backed and returns the same shape | Global API |
| Legal data client         | `get_action_legal_assessments(country_code)` | S3/mock/deprecated API switch (`HIAP_MEED_LEGAL_DATA_SOURCE`); `s3` is the default and reads the private CSV configured by `HIAP_MEED_LEGAL_S3_BUCKET` and `HIAP_MEED_LEGAL_S3_KEY`; `mock` is file-backed; `api` raises before HTTP as a deprecated guard | private S3 legal classification CSV |
| Action policy scores data client | `get_action_policy_scores(locode)`    | Mock/API switch (`HIAP_MEED_ACTION_POLICY_SCORES_DATA_SOURCE`); `api` performs synchronous HTTP GET `/api/v1/cities/{locode}/action-policy-scores`; `mock` is file-backed | Global API |
| Action mitigation feasibility scores data client | `get_action_mitigation_feasibility_scores(locode, country_code)` | Mock/API switch (`HIAP_MEED_ACTION_MITIGATION_FEASIBILITY_SCORES_DATA_SOURCE`); `api` performs synchronous HTTP GET `/api/v1/cities/{locode}/action-mitigation-feasibility-scores?country_code=...`; `mock` is file-backed | Global API |
| Action financial feasibility scores data client | `get_action_financial_feasibility_scores(locode, country_code)` | Mock/API switch (`HIAP_MEED_ACTION_FINANCIAL_FEASIBILITY_SCORES_DATA_SOURCE`); `api` performs synchronous HTTP GET `/api/v1/cities/{locode}/climate-finance/feasibility?country_code=...`; `mock` is file-backed | Global API |

Clients are injected via FastAPI's `Depends()` pattern. The city, action, action policy scores, mitigation feasibility, and financial feasibility clients default to their live upstream APIs. The legal client defaults to the internal S3-backed CSV source.

Action API note:
- `GET /api/v1/action-pathways` is called with `lang=all` and without `limit` so all available localized text maps are retained
- the old live legal endpoint `GET /api/v1/action-legal-assessments?countryCode=...` is intentionally retained only as a deprecated failure path; legal rows now come from the internal S3 CSV and are mapped into the existing legal record contract
- legal S3 fetch failures are fail-closed: missing credentials, access denial, missing bucket/key, or S3 connectivity errors return an upstream dependency error instead of running ranking with neutral legal defaults
- mitigation feasibility now comes from the separate city-scoped scores endpoint and missing action rows use the neutral `0.5` fallback in Feasibility scoring
- financial feasibility comes from the compact climate-finance feasibility batch endpoint; prioritization uses this compact batch result; output-plan enrichment additionally fetches the opportunities and projects catalogues through dedicated clients, with independent failure boundaries

Fetch metadata note:
- city attributes, action pathways, action policy scores, action mitigation feasibility scores, and action financial feasibility scores expose upstream generated-at metadata in their current contracts, so artifacts record `source_metadata.upstream_generated_at_utc`
- successful legal S3 fetch artifacts record the logical `s3:GetObject legal classification CSV` operation, requested country code, object key suffix, ETag, and S3 `LastModified` timestamp when available

Feasibility artifact note:
- the diagnostic feasibility step artifact (`<event-index>_feasibility.json`; the index depends on preceding events) keeps the full grouped feasibility breakdown under `legal`, `mitigation_feasibility`, and `financial_feasibility`
- the API response keeps `ranked_actions[].evidence_summary.feasibility` intentionally smaller: it uses the same grouped top-level component keys, but only returns the compact consumer-facing subset plus `feasibility_score`

---

## Request lifecycle

Prioritization:

```mermaid
sequenceDiagram
    participant FE as CityCatalyst backend / external caller
    participant API as hiap-meed FastAPI
    participant Orch as Orchestrator
    participant Clients as Data clients (API/S3 by default)
    participant LLM as OpenAI

    FE->>API: POST /v1/prioritize PrioritizerApiRequest (meta.requestId + requestData.cityDataList)
    Note over API: FastAPI validates request body (Pydantic)
    API->>Orch: run_prioritization(locode, city_emissions_context, clients, per_city_options...)
    Orch->>Clients: get_city / list_actions / get_action_legal_assessments / get_action_policy_scores / feasibility score fetches
    Clients-->>Orch: CityData / Action[] / legal assessments / action policy scores / mitigation and financial feasibility scores
    Note over Orch: Hard Filter -> Impact -> Alignment -> Feasibility -> Weighted Sum
    opt createExplanations=true
    Orch->>LLM: Generate one canonical English explanation batch
    LLM-->>Orch: Validated English explanations
    Orch->>LLM: Translate canonical batch if non-English languages requested
    LLM-->>Orch: Vocabulary-constrained translations
    end
    Orch-->>API: PrioritizationResponse (per city)
    API-->>FE: 200 PrioritizerApiResponse (results[])
```

Output-plan report:

```mermaid
sequenceDiagram
    participant FE as CityCatalyst backend / external caller
    participant API as hiap-meed FastAPI
    participant Context as Report context builders
    participant Clients as Data clients
    participant LLM as OpenAI

    FE->>API: POST /v1/reports/output-plan CityActionReportApiRequest
    Note over API: Queue for one of 3 per-pod report slots and prepend canonical en
    API->>Context: build_report_context_with_live_enrichment(...)
    Context->>Context: Validate selected city/action against snapshot
    Context->>Clients: Fetch live city/action/policy/legal/feasibility enrichment
    Clients-->>Context: Source data and source metadata
    Context-->>API: ReportContext
    API->>Context: Build 8 isolated English chapter inputs
    par Eight English chapter calls
        API->>LLM: Generate one strict structured English chapter
        LLM-->>API: Validated English chapter
    end
    API->>Context: Build deterministic terminology for target languages
    API->>LLM: Translate complete English report if non-English languages requested
    LLM-->>API: Strict batched translation response
    Note over API: Validate language/chapter coverage, order, URLs, and aggregate localized dictionaries
    API-->>FE: 200 CityActionReportApiResponse (localized chapters[] for one action)
```

The output-plan report endpoint is stateless. CityCatalyst already stores ranking request/response snapshots in `MeedRankSnapshot`. Its backend loads the stored snapshot for report generation and persists generated reports in `MeedActionReport` (see [`MeedApiService.ts`](../../app/src/backend/MeedApiService.ts)). The earlier standalone prototype used browser local storage. `hiap-meed` does not persist report state; it validates the supplied snapshot and refetches additional source data only where the prioritization response is not detailed enough for the report. Report requests always include canonical English in their normalized response language list. English chapters are generated once, while all additional requested languages are faithful translations of that completed report. Reports, post-ranking action explanations, and the separate explanation-translation endpoint share recurring frontend terminology from `app/modules/prioritizer/translations.yaml`; official names remain unchanged while descriptive prose is generated or translated.

Freshness caveat: the supplied snapshot preserves the ranking basis, but additional report evidence is fetched live and may differ from the source data available during prioritization. Frontend/product still need to define staleness checks and user warnings when inputs or upstream source data changed after prioritization.

---

## Pipeline stages summary

| Stage        | Purpose                                                         | Removes / produces                      |
| ------------ | --------------------------------------------------------------- | --------------------------------------- |
| Hard Filter  | Remove ineligible actions (exclusions, blocked legal verdicts) | Discards actions; produces eligible set |
| Impact       | Score emissions reduction potential per city                    | Impact score per action                 |
| Alignment    | Score alignment with city strategy and action policy scores           | Alignment score per action              |
| Feasibility  | Score realistic implementability for the city                   | Feasibility score per action            |
| Weighted Sum | Aggregate pillar scores, sort, apply `top_n`                    | `ranked_action_ids` + `ranked_actions`  |

See [`highlevel-architecture.md`](highlevel-architecture.md) for the overview and [`pipeline-description.md`](pipeline-description.md) for each block's scoring logic and diagrams.

Current flow note:
- exclusion preview and prioritization are intentionally separate request flows
- exclusion preview resolves raw exclusion preferences into proposals for user review
- prioritization consumes confirmed `excludedActionIds` and runs the scoring pipeline
- prioritization artifacts are assembled in the orchestrator layer, while exclusion preview artifacts are currently assembled from `api.py`

