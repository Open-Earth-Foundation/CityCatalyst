# A Tech Deep Dive into CityCatalyst

**The open-source climate journey platform for cities — from measuring emissions to unlocking climate finance.**

CityCatalyst, built by the [Open Earth Foundation](https://openearth.org), helps cities act on climate change without advanced technical skills. It begins with a GPC-compliant greenhouse-gas inventory and guides cities through the full climate journey: assessing climate risk, prioritizing high-impact actions, and preparing finance-ready projects — AI-assisted and open source throughout.

This document is a written companion to the live technical walkthrough: the architecture, the data model, the interoperability surfaces, the AI layer, the data platform, and the cloud setup — each section with direct links into the codebase so your team can verify everything independently.

- **Live platform:** [citycatalyst.io](https://citycatalyst.io)
- **Source code:** [github.com/Open-Earth-Foundation/CityCatalyst](https://github.com/Open-Earth-Foundation/CityCatalyst)
- **License:** [AGPL-3.0](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/LICENSE) — fully open source, no license fees, no vendor lock-in

---

This overview describes repository capabilities, not a live deployment audit. Feature flags, credentials, and deployment configuration determine availability; external services and linked repositories were not independently verified.

## 1. Platform at a glance

| Dimension | Today |
|---|---|
| Deployable services | Core services shown below: web platform, global data API, AI advisor, and two prioritization variants; the repo also includes `hiap-brazilv3` |
| Public REST API | `/api/v1`; OpenAPI generated from route annotations with `npm run openapi:build` |
| Data model | Typed app models and service-specific schemas under migration control (Sequelize + Alembic) |
| Standards | GPC (GHG Protocol for Cities) in the schema; OAuth 2.0 + RFC 8414; OpenAPI; MCP |
| Languages | English, German, Spanish, French, Portuguese (i18n built into routing) |
| Disclosure | CDP submission integration (requires configured access) |
| Deployment | Docker + Kubernetes (AWS EKS), GitHub Actions CI/CD, branch-based promotion |
| Visualization | Custom React + Nivo (MIT) charts — zero visualization licensing cost |

---

## 2. Architecture overview

CityCatalyst is a monorepo of cooperating services, with service-specific CI pipelines and Kubernetes manifests; database use varies by service:

```mermaid
flowchart LR
    subgraph Clients
        U[City & org users<br/>web browser]
        T[Third-party apps<br/>via OAuth + SDKs]
        A[AI agents<br/>via MCP]
    end

    subgraph "CityCatalyst platform"
        APP["app<br/>Next.js UI + REST API v1<br/>OAuth server · MCP server"]
        GA["global-api<br/>FastAPI<br/>analytical read layer"]
        CA["climate-advisor<br/>FastAPI<br/>RAG assistant"]
        HIAP["hiap / hiap-meed<br/>action prioritization<br/>+ plan generation"]
    end

    subgraph "Data stores"
        OP[(App DB<br/>PostgreSQL)]
        DW[(ccglobal DWH<br/>PostgreSQL · PostGIS functions)]
        VDB[(pgvector<br/>knowledge embeddings)]
        S3[(AWS S3<br/>files & documents)]
    end

    EXT[CDP disclosure<br/>system]

    U --> APP
    T --> APP
    A --> APP
    APP --> OP
    APP --> S3
    APP --> GA
    APP --> CA
    APP --> HIAP
    GA --> DW
    CA --> VDB
    APP --> EXT
```

The services:

| Service | What it does | Stack | Code |
|---|---|---|---|
| **app** | Web platform: UI, REST API (`/api/v1`), OAuth 2.0 authorization server, MCP server, GHGI calculation engine, RBAC | Next.js / TypeScript | [`/app`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/app) |
| **global-api** | Global emissions, risk & action data API over the analytical warehouse | Python / FastAPI / PostgreSQL (PostGIS functions in boundary queries) | [`/global-api`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/global-api) |
| **climate-advisor** | Conversational AI advisor (RAG + tool-calling agents) | Python / FastAPI / pgvector | [`/climate-advisor`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/climate-advisor) |
| **hiap** | High-Impact Actions & Plans: ML action ranking + plan generation | Python / FastAPI | [`/hiap`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/hiap) |
| **hiap-meed** | MEED energy-model variant of the prioritizer | Python / FastAPI | [`/hiap-meed`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/hiap-meed) |
| **api-demo** | Working example of an external app integrating via OAuth | Static / Nginx | [`/api-demo`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/api-demo) |

---

## 3. Data model: multi-tenancy and standards in the schema

The core hierarchy — **Organization → Project → City → Inventory** — supports national programs, city networks, and single cities on the same deployment. Emissions are stored at activity/gas granularity with explicit emission factors, so every number is traceable to its factor and methodology.

```mermaid
erDiagram
    ORGANIZATION ||--o{ PROJECT : "has"
    PROJECT ||--o{ CITY : "has"
    CITY ||--o{ INVENTORY : "yearly GPC inventories"
    CITY ||--o{ HIAP_RANKING : "action rankings"
    INVENTORY ||--o{ INVENTORY_VALUE : "per GPC sector"
    INVENTORY_VALUE ||--o{ ACTIVITY_VALUE : "activity data"
    ACTIVITY_VALUE ||--o{ GAS_VALUE : "per gas"
    GAS_VALUE }o--|| EMISSIONS_FACTOR : "uses"
    DATA_SOURCE ||--o{ INVENTORY_VALUE : "feeds (auto-connect)"
    ORGANIZATION ||--o{ OAUTH_CLIENT : "registered apps"
    ORGANIZATION ||--o{ MODULE : "enabled modules"
    USER }o--o{ CITY : "role-scoped access"
```

Highlights, with code:

- **Climate risk (CCRA) is not stored in the core schema.** The dashboard reads external risk data at request time ([`CcraApiService.ts`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/backend/ccra/CcraApiService.ts)).
- **The GPC standard lives in the schema.** The full questionnaire structure is data, keyed by GPC reference numbers: [`manual-input-hierarchy.json`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/util/form-schema/manual-input-hierarchy.json).
- **Typed data models** under [`app/src/models`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/app/src/models) — see [`Organization.ts`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/models/Organization.ts), [`City.ts`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/models/City.ts), [`Inventory.ts`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/models/Inventory.ts), [`EmissionsFactor.ts`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/models/EmissionsFactor.ts).
- **External data sources have catalog entries and service-side connection logic** — the [`DataSource`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/models/DataSource.ts) family models sources with their scopes, methodologies and reporting levels, and the auto-connect service fills inventories from them.
- **Third-party apps, API tokens, and pluggable modules are first-class citizens** of the core schema: [`OAuthClient.ts`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/models/OAuthClient.ts), [`PersonalAccessToken.ts`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/models/PersonalAccessToken.ts), [`Module.ts`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/models/Module.ts).
- **Role-based access control** follows organization admin → project admin → collaborator → public reader. Shared permission helpers resolve roles; every handler must still authorize the specific resource and operation it serves; see [permission behavior](../app/src/backend/permissions/permissions.md).

---

## 4. Interoperability: four doors into the same platform

Interoperability is not a feature of CityCatalyst; it is the architecture. There are four independent, standards-based ways to build on the platform:

```mermaid
flowchart TB
    subgraph "Four doors into the platform"
        D1["REST API /api/v1<br/>OpenAPI generated from code"]
        D2["OAuth 2.0 server<br/>RFC 8414 · PKCE · refresh tokens"]
        D3["SDKs<br/>TypeScript + Python, CI-generated"]
        D4["MCP server<br/>tools for AI agents"]
    end

    CORE["CityCatalyst core<br/>RBAC-enforced services"]

    D1 --> CORE
    D2 --> D1
    D3 --> D1
    D4 --> CORE

    CORE --> CDP["CDP<br/>submission integration"]
    CORE -.-> NEXT["Additional disclosure<br/>destinations (roadmap)"]
    D2 --> OIDC["OpenID Connect<br/>ID tokens · userinfo · JWKS"]

    style NEXT stroke-dasharray: 5 5
```

*(Solid = implemented in the repository; dashed = possible future integrations, not implemented here.)*

**Door 1 — REST API.** Route handlers under [`app/src/app/api/v1`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/app/src/app/api/v1). The OpenAPI generator reads route annotations via `npm run openapi:build`; the SDK workflow builds and lints that spec. Annotations still require maintenance and do not guarantee runtime contract coverage. Reference: [API wiki](https://github.com/Open-Earth-Foundation/CityCatalyst/wiki).

**Door 2 — OAuth 2.0 / OpenID Connect authorization server.** When `OAUTH_ENABLED` is enabled, external applications obtain tokens via the authorization-code flow with PKCE and refresh tokens, and act on a user's behalf under that user's exact permissions. Discovery follows OpenID Connect Discovery and RFC 8414: [`.well-known/openid-configuration/route.ts`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/app/.well-known/openid-configuration/route.ts). The token route also issues an ID token for the `openid` scope, with userinfo and JWKS endpoints advertised by discovery. Code: [`token/route.ts`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/app/api/v1/token/route.ts). An example client ships in the repo: [`api-demo`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/api-demo).

**Door 3 — Generated SDKs.** TypeScript and Python client SDKs are generated from the OpenAPI spec and packaged by CI for matching API-path pushes to `develop` or manual runs. Ruby, Swift, and Kotlin jobs exist but are disabled (`if: false`): [`sdk-generator.yml`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/.github/workflows/sdk-generator.yml). The enabled jobs build and upload package artifacts; the workflow has no public registry publishing step (npm or PyPI).

**Door 4 — MCP server.** CityCatalyst ships a [Model Context Protocol](https://modelcontextprotocol.io) server for external AI assistants and agent frameworks: tools for cities, inventories, emissions, city profiles and action plans, behind the same authentication (`get_climate_risk_assessment` is registered but returns "Tool not yet implemented"). Climate Advisor does not use MCP: it reaches CityCatalyst through module capability registries and the internal routes under `/api/v1/internal/ca/` (mainly `capabilities/`, plus concept-note uploads and token exchange), plus a few REST API v1 reads. Code: [`app/src/lib/mcp`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/app/src/lib/mcp), with agent discovery at [`.well-known/mcp-server`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/app/src/app/api/v1/.well-known/mcp-server).

**Disclosure.** The platform implements machine-to-machine inventory submission to CDP ([`CDPService.ts`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/backend/CDPService.ts)) — access depends on CDP credentials and configuration. A generalized disclosure adapter framework for additional destinations (GCoM/ICLEI systems) is not established by this integration.

---

## 5. The AI layer

```mermaid
flowchart LR
    subgraph Inputs
        INV[City inventory<br/>+ context]
        DOCS[Documents<br/>PDF / reports]
        KB[Curated climate<br/>knowledge base]
    end

    subgraph "AI services"
        OCR[OCR ingestion]
        RAG["Climate Advisor<br/>RAG + tool-calling agents"]
        RANK["HIAP prioritizer<br/>ML action ranking"]
        PLAN["Plan creator<br/>draft CAP generation"]
    end

    VDB[(pgvector)]

    DOCS --> OCR --> RAG
    KB --> VDB --> RAG
    INV --> RANK --> PLAN
    RAG <--> |internal capability routes + REST API| CC[CityCatalyst core data]
    RANK --> CC
```

- **Climate Advisor** ([`/climate-advisor`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/climate-advisor)) — a FastAPI service doing retrieval-augmented generation over a curated climate knowledge base (PostgreSQL + pgvector), with tool-calling agents. Chat models and routing are configured through OpenRouter ([`llm_config.yaml`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/climate-advisor/llm_config.yaml)); embeddings use OpenAI configuration. Operating costs also include storage, infrastructure, and other configured upstream services.
- **Document ingestion** — city documents (PDFs, reports) are processed through a durable OCR job queue into structured data.
- **HIAP** ([`/hiap`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/hiap)) — ranks climate actions for a city from its inventory and context (ML comparator + LLM reasoning), then generates draft action plans. Implemented in the repository: see [`hiap/app/prioritizer`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/hiap/app/prioritizer) and the plan creator bundle.
- **Modularity proof:** [`/hiap-meed`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/hiap-meed) runs the MEED energy model as a sibling service with its own API and app integration — the pattern for plugging in alternative models.

---

## 6. The data platform

```mermaid
flowchart LR
    subgraph Sources
        S1[National statistics]
        S2[Emission factor<br/>libraries]
        S3X[Climate risk +<br/>satellite datasets]
        S4[City manual entry<br/>+ CSV/XLSX/PDF import]
    end

    subgraph "ETL"
        MAGE["Mage.ai pipelines<br/>raw → modelled → reporting"]
    end

    subgraph Storage
        DW[("ccglobal DWH<br/>PostgreSQL · PostGIS functions")]
        OP[("App DB<br/>PostgreSQL")]
        S3B[("AWS S3<br/>documents")]
    end

    subgraph Serving
        GA[global-api<br/>FastAPI]
        APP[app<br/>UI + API + dashboards]
        PUB[Public city<br/>dashboards]
        CDP[CDP submission]
    end

    S1 & S2 & S3X --> MAGE --> DW --> GA --> APP
    S4 --> APP --> OP
    APP --> S3B
    APP --> PUB
    APP --> CDP
```

- **Analytical warehouse (`ccglobal`)** — PostgreSQL, organized in medallion layers (raw → modelled → reporting). Geospatial today, precisely stated: boundary routes query with PostGIS functions (`ST_AsText`, `ST_Area`, `ST_Transform` — see [`city_boundaries_endpoint.py`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/global-api/routes/legacy/city_boundaries_endpoint.py)) requiring a database provisioned with PostGIS, and the service depends on geopandas/shapely/geojson; the extension must be provisioned on the database; no enabling migration was found, and the `modelled` schema currently stores geometry as text. Analytical endpoints are exposed through [`global-api/routes`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/global-api/routes) (city boundaries, citywide emissions, risk assessments, emission-factor catalogs, climate actions, and more).
- **ETL** — ingestion runs as versioned, reviewable [Mage.ai](https://www.mage.ai) pipeline code in a dedicated repository: [CityCatalyst-global-data](https://github.com/Open-Earth-Foundation/CityCatalyst-global-data).
- **Clean separation of concerns** — operational database (user data, drafts, app state) vs. analytical warehouse (curated global datasets) vs. object storage (unstructured files).
- **Multi-path city data ingestion** — deterministic format adapters for standard files, AI interpretation for non-standard tables, and OCR for PDFs — all feeding one review-then-approve workflow. See the ingestion services in [`app/src/backend`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/app/src/backend).
- **Dashboards** — custom React + [Nivo](https://nivo.rocks) (MIT-licensed) charts, fully brandable, zero visualization licensing cost.

---

## 7. Cloud & operations

```mermaid
flowchart TB
    DEV[Merge to develop /<br/>version tag] --> GH[GitHub Actions<br/>test → build → deploy]
    GH --> ECR[(GitHub Container<br/>Registry)]

    subgraph "AWS — region is a configuration choice"
        subgraph EKS["EKS Kubernetes cluster"]
            NS1[dev environment<br/>service deployments]
            NS2[prod environment<br/>service deployments]
        end
        RDS[(PostgreSQL databases<br/>configured endpoints)]
        S3C[(S3 buckets)]
    end

    ECR --> NS1
    ECR --> NS2
    NS1 & NS2 --> RDS
    NS1 & NS2 --> S3C
```

- **Everything is containerized** (Docker) and deployed to **Kubernetes on AWS EKS**. Manifests are in the repo: [`/k8s`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/k8s) — deployments, services, migration jobs, and scheduled workers. Service-specific manifests also live under each service’s `k8s` directory.
- **CI/CD** — per-service GitHub Actions pipelines with branch-based promotion (`develop` → dev, `main` → test, version tags → production): [`.github/workflows`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/.github/workflows).
- **Databases** — PostgreSQL endpoints are deployment configuration; Climate Advisor configurations reference RDS/Aurora, while root manifests also include in-cluster PostgreSQL deployments. Unstructured files use S3.
- **Portability by construction** — the critical path is vanilla Kubernetes + PostgreSQL + S3, with AWS-specific deployment and storage integrations. Current workflows specify `us-east-1`; operating elsewhere requires updating those settings and provisioning the required services; and because the platform is AGPL open source, the entire stack can be independently operated by any party.
- **Scaling** — Kubernetes deployments define replicas and resource settings. No HorizontalPodAutoscaler manifests were found in the service deployment directories; capacity and performance at larger city counts require measurement.

---

## 8. Standards & licensing summary

| Area | Standard |
|---|---|
| GHG accounting | GPC (Global Protocol for Community-Scale GHG Inventories) — encoded in the schema |
| API description | OpenAPI, generated from route annotations with `npm run openapi:build` |
| Authorization | OAuth 2.0: authorization-code + PKCE, refresh tokens, RFC 8414 discovery |
| AI integration | Model Context Protocol (MCP) |
| Disclosure | Live CDP machine-to-machine submission |
| License | AGPL-3.0 — free to use, inspect, run, and fork; no vendor lock-in |
| Visualization | MIT-licensed charting (Nivo) — no proprietary BI licensing |

---

## 9. Technical resource index

Everything referenced above, in one place:

**Entry points**

| Resource | Link |
|---|---|
| Live platform | [citycatalyst.io](https://citycatalyst.io) |
| Source repository | [github.com/Open-Earth-Foundation/CityCatalyst](https://github.com/Open-Earth-Foundation/CityCatalyst) |
| Project README (architecture, quick start) | [README.md](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/README.md) |
| API documentation wiki | [CityCatalyst wiki](https://github.com/Open-Earth-Foundation/CityCatalyst/wiki) |
| License | [AGPL-3.0](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/LICENSE) |
| Open Earth Foundation | [openearth.org](https://openearth.org) |

**Platform core**

| Resource | Link |
|---|---|
| Web platform + API service | [`/app`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/app) |
| REST API routes (`/api/v1`) | [`/app/src/app/api/v1`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/app/src/app/api/v1) |
| Typed data models | [`/app/src/models`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/app/src/models) |
| Backend service layer | [`/app/src/backend`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/app/src/backend) |
| GPC questionnaire schema (as data) | [`manual-input-hierarchy.json`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/util/form-schema/manual-input-hierarchy.json) |
| Internationalization (5 languages) | [`/app/src/i18n`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/app/src/i18n) |

**Interoperability**

| Resource | Link |
|---|---|
| OAuth 2.0 / OpenID Connect discovery endpoint (RFC 8414) | [`.well-known/openid-configuration/route.ts`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/app/.well-known/openid-configuration/route.ts) |
| MCP server + agent tools | [`/app/src/lib/mcp`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/app/src/lib/mcp) |
| MCP agent discovery endpoint | [`.well-known/mcp-server`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/app/src/app/api/v1/.well-known/mcp-server) |
| SDK generation pipeline (TS + Python) | [`sdk-generator.yml`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/.github/workflows/sdk-generator.yml) |
| CDP disclosure integration | [`CDPService.ts`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/app/src/backend/CDPService.ts) |
| Example external OAuth client | [`/api-demo`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/api-demo) |

**Data & AI services**

| Resource | Link |
|---|---|
| Global data API (PostgreSQL; PostGIS functions in boundary routes) | [`/global-api`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/global-api) · [routes](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/global-api/routes) |
| ETL pipelines (Mage.ai) | [CityCatalyst-global-data](https://github.com/Open-Earth-Foundation/CityCatalyst-global-data) |
| Climate Advisor (RAG assistant) | [`/climate-advisor`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/climate-advisor) |
| LLM provider configuration | [`llm_config.yaml`](https://github.com/Open-Earth-Foundation/CityCatalyst/blob/develop/climate-advisor/llm_config.yaml) |
| Action prioritization (HIAP) | [`/hiap`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/hiap) · [prioritizer](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/hiap/app/prioritizer) |
| MEED model variant | [`/hiap-meed`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/hiap-meed) |

**Operations**

| Resource | Link |
|---|---|
| CI/CD pipelines | [`/.github/workflows`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/.github/workflows) |
| Kubernetes manifests | [`/k8s`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/k8s) |
| Architecture docs in-repo | [`/docs`](https://github.com/Open-Earth-Foundation/CityCatalyst/tree/develop/docs) |

**Related Open Earth Foundation work**

| Resource | Link |
|---|---|
| OpenClimate (climate accounting data) | [github.com/Open-Earth-Foundation/OpenClimate](https://github.com/Open-Earth-Foundation/OpenClimate) |
| Model Context Protocol (standard) | [modelcontextprotocol.io](https://modelcontextprotocol.io) |
| GPC standard (GHG Protocol) | [ghgprotocol.org/ghg-protocol-cities](https://ghgprotocol.org/ghg-protocol-cities) |

---

*CityCatalyst is developed in the open by the [Open Earth Foundation](https://openearth.org). Questions, integration ideas, or contributions are welcome — through [GitHub issues](https://github.com/Open-Earth-Foundation/CityCatalyst/issues) or directly with the OEF team.*
