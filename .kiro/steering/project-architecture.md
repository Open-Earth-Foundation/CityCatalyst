---
inclusion: always
---

<!-- Mirrors .cursor/rules/project-architecture.mdc — keep both in sync. Description: CityCatalyst project architecture, monorepo structure, and core conventions -->
# CityCatalyst Architecture

## Monorepo Structure

Selected application and infrastructure directories:

```
CityCatalyst/
├── app/                    # Next.js 16 (App Router) — main product
│   ├── src/app/            # Pages & API routes (locale: [lng])
│   ├── src/components/     # React components (Chakra UI v3)
│   ├── src/services/       # RTK Query API, PDF
│   ├── src/backend/        # Server services (UserService, InventoryService...)
│   ├── src/models/         # Sequelize models (PostgreSQL)
│   ├── src/hooks/          # Custom React hooks
│   ├── src/util/           # Shared utilities, validation (Zod), types
│   ├── src/lib/            # Auth, theme, highlight, custom errors
│   ├── src/i18n/           # i18next config + locales/{en,de,es,fr,pt}
│   ├── src/features/       # Redux slices
│   ├── migrations/         # Sequelize migrations (.cjs)
│   └── seeders/            # Sequelize seeders (.cjs)
├── global-api/             # Python FastAPI — data services
├── climate-advisor/        # Python FastAPI — chat/RAG and concept-note workflows (OpenAI Agents SDK)
├── hiap/                   # Python FastAPI — prioritization (ML/LLM)
├── hiap-meed/              # Python FastAPI — MEED scoring
├── hiap-brazilv3/          # Python FastAPI — Brazil methodology scaffold with mock scoring
├── k8s/                    # Shared Kubernetes manifests
└── .github/workflows/      # CI/CD (GitHub Actions)
```

## Tech Stack (app/)

| Layer | Technology |
|-------|-----------|
| Framework | Next.js 16 (App Router) |
| UI | Chakra UI v3 + Emotion + next-themes |
| State | Redux Toolkit + RTK Query |
| Auth | NextAuth v4 (identity OIDC provider, JWT) |
| DB/ORM | PostgreSQL + Sequelize v6 |
| Forms | react-hook-form + Zod |
| i18n | i18next + react-i18next |
| Charts | Nivo |
| Testing | Jest (unit/API) + Playwright (E2E) |

## Path Alias

`@/` maps to `app/src/` — always use `@/` for imports inside `app/`, except inside a `src/modules/<package>` package, which uses relative imports.

## Key Conventions

Paths below are relative to `app/`. These are development conventions; some
specialized routes and modules have their own implementations.

- Versioned product API routes live under `src/app/api/v1/`; use the `apiHandler` wrapper from `@/util/api` for standard handlers
- Pages use `[lng]` locale segment: `src/app/[lng]/...`
- Backend services in `src/backend/` (e.g. `UserService`, `InventoryService`)
- Validation schemas in `src/util/validation.ts` using Zod
- Types in `src/util/types.ts`, enums in `src/util/enums.ts`
- Feature flags in `src/modules/shared/feature-flags.ts`
- Error handling centralized in `errorHandler` within `src/util/api.ts`
- Logger: `import { logger } from "@/modules/shared"` (pino)

## Domain Glossary

- **GPC**: Global Protocol for Community-Scale GHG Emissions
- **GHGI**: Greenhouse Gas Inventory
- **Inventory**: A city's emissions data for a specific year
- **Sector/SubSector/SubCategory**: GPC hierarchy for emissions classification
- **ActivityValue/GasValue**: Emissions data entries
- **InventoryValue**: Inventory emissions record with optional sector, sub-sector and sub-category references; links activity and gas values
- **HIAP**: High Impact Action Prioritization
- **CCRA**: Climate Change Risk Assessment
- **Locode**: UN/LOCODE city identifier
