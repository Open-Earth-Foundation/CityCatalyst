# CityCatalyst

**The open-source climate journey platform for cities — from measuring emissions to unlocking climate finance.**

[![codecov](https://codecov.io/github/Open-Earth-Foundation/CityCatalyst/graph/badge.svg?token=FD69J1XR6M)](https://app.codecov.io/github/Open-Earth-Foundation/CityCatalyst/tree/develop)
[![License: AGPL v3](https://img.shields.io/badge/License-AGPL_v3-blue.svg)](./LICENSE)

CityCatalyst helps cities act on climate change without advanced technical skills.
It begins with a GPC-compliant greenhouse-gas inventory, then guides cities through
the full climate journey: assessing climate risk, prioritizing high-impact actions,
and preparing finance-ready projects — AI-assisted and open source throughout.

Built by the [Open Earth Foundation](https://openearth.org).

---

## The climate journey

CityCatalyst organizes its tools into four stages (the **Journey Navigator**):

| Stage                          | What cities do                              | Core modules               |
| ------------------------------ | ------------------------------------------- | -------------------------- |
| **Assess & Analyze**           | Measure emissions, assess climate risk      | **GHGI**, **CCRA**         |
| **Plan**                       | Prioritize and sequence high-impact actions | **HIAP** (Actions & Plans) |
| **Implement**                  | Develop projects and concept notes          | Concept Note Builder (feature-gated), partner modules |
| **Monitor, Evaluate & Report** | Track and report progress                   | _(partner modules)_        |

**Core modules** (availability depends on deployment configuration and feature flags):

- **GHGI** — Greenhouse-gas inventory aligned with the Global Protocol for Community-Scale (GPC). Loads available datasets and guides cities to a solid emissions baseline.
- **CCRA** — Climate Risk & Vulnerability Assessment. Identify exposed infrastructure and develop adaptation strategies.
- **HIAP** — High-Impact Actions & Plans. Identify, prioritize, and co-create practical, implementation-ready climate action plans.

The Journey Navigator also hosts a growing catalog of **partner/experimental modules**
(e.g. the Flourish climate-finance suite, NBS & Rooftop-Solar project builders, geospatial
risk maps). These examples are independently hosted and surfaced in-app via the module catalog.
The app also includes a feature-gated Concept Note Builder and an internal MEED+
planning module; catalog entries do not by themselves establish deployment readiness.

## Architecture

CityCatalyst is a monorepo of cooperating services:

| Path                                           | Service                                  | Stack                       |
| ---------------------------------------------- | ---------------------------------------- | --------------------------- |
| [`app/`](./app)                                | Main web app — UI + REST API (`/api/v1`) | Next.js / TypeScript        |
| [`global-api/`](./global-api)                  | Global emissions, risk & action data API | Python / FastAPI / PostgreSQL  |
| [`climate-advisor/`](./climate-advisor)        | Conversational AI advisor                | Python / FastAPI / pgvector |
| [`hiap/`](./hiap), [`hiap-meed/`](./hiap-meed) | Action prioritization & plan generation  | Python / FastAPI            |
| [`hiap-brazilv3/`](./hiap-brazilv3) | Brazil-specific action prioritization | Python / FastAPI |
| [`api-demo/`](./api-demo)                      | Example OAuth API client                 | Static / Nginx              |
| [`k8s/`](./k8s)                                | Kubernetes manifests (dev / test / prod) | YAML                        |

**Data standard:** GPC (Global Protocol for Community-Scale GHG Inventories).

## Integrating with CityCatalyst

CityCatalyst is built to be extended and integrated:

- **REST API** — served under `/api/v1`, with an OpenAPI JSON endpoint at `/api/openapi/json/`, see the [API wiki](https://github.com/Open-Earth-Foundation/CityCatalyst/wiki).
- **OAuth 2.0** — external apps authenticate via a standards-based authorization server (RFC 8414 discovery, PKCE).
- **Client SDKs** — generated from the OpenAPI spec (TypeScript & Python) via CI. The workflow uploads package artifacts; it has no registry publishing step.
- **MCP server** — a [Model Context Protocol](https://modelcontextprotocol.io) server exposes CityCatalyst tools (inventories, emissions, cities, action plans, risk) to AI agents.

## Quick start

Full setup instructions live in [`app/README.md`](./app#citycatalyst). Use Node.js
matching `app/package.json` (`^22.21.1`), npm, and Docker for the database script.
This starts the web app; other services and integrations require their own configuration.
In short:

```bash
git clone https://github.com/Open-Earth-Foundation/CityCatalyst.git
cd CityCatalyst/app
npm install
bash scripts/start-db.sh   # starts a local Postgres via Docker
cp env.example .env        # edit configuration and replace example secrets
npm run db:migrate && npm run db:seed
npm run dev
```

## Deployment

Containerized (Docker), with **GitHub Actions** workflows configured to deploy to **AWS EKS** and images
published to the GitHub Container Registry. Branch-based promotion: `develop` → dev,
`main` → test, version tags (`vX.Y.Z`) → production. See [`.github/workflows/`](./.github/workflows)
and [`k8s/`](./k8s).

## Documentation

- [App README & developer setup](./app#citycatalyst)
- [API documentation & wiki](https://github.com/Open-Earth-Foundation/CityCatalyst/wiki)

## Contributing

Contributions are welcome. Please open an issue to discuss substantial changes before
submitting a PR. Code is formatted with Prettier (TS) / Black (Python); PRs must pass
tests (Jest, Playwright, pytest), linting, and the OpenAPI lint check.

## License

[GNU Affero General Public License v3.0](./LICENSE) — © Open Earth Foundation,
a nonprofit public benefit corporation from California, USA.
