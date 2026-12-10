## HIAP architecture (overview)

This document complements `hiap/README.md` with a slightly more detailed view of how HIAP is structured and what it depends on.

### Component diagram

```mermaid
flowchart TB
  Client["Client application"] -->|HTTP| FastAPI["FastAPI app (hiap/app/main.py)"]

  subgraph Routers["API routers mounted by FastAPI"]
    Prioritizer["/prioritizer/*"]
    PlanCreator["/plan-creator/*"]
    LegacyPlanCreator["/plan-creator-legacy/*"]
  end

  FastAPI --> Prioritizer
  FastAPI --> PlanCreator
  FastAPI --> LegacyPlanCreator

  subgraph Execution["Background execution"]
    Exec["Background threads; bulk prioritizer process pool"]
    Memory["In-memory task stores"]
  end

  Prioritizer --> Exec
  PlanCreator --> Exec
  LegacyPlanCreator --> Exec
  Exec --> Memory

  subgraph External["External services"]
    GlobalAPI["CityCatalyst Global API (CCGLOBAL_API_BASE_URL)"]
    OpenAI["OpenAI provider (env configured)"]
    S3["AWS S3 bucket (vector stores)"]
  end

  Prioritizer --> GlobalAPI
  PlanCreator --> GlobalAPI
  Prioritizer --> OpenAI
  PlanCreator --> OpenAI
  LegacyPlanCreator --> OpenAI

  RunSh["Docker startup: app/run.sh"] -->|starts| FastAPI
  RunSh -. downloads unless skipped .-> S3
```

### Operational notes

- **Docs-first usage**: once the server is running, the canonical interface is `GET /docs` (Swagger UI).
- **Async workflow**: many endpoints return a `taskId` and require polling a progress endpoint before fetching results.
- **Task persistence**: task state is stored **in memory**, in separate feature dictionaries. Restarting loses tasks; separate API worker processes do not share these dictionaries.
- **LLM tracing**: prioritizer/plan structured-output helpers keep LangSmith `@traceable` on the function, but use an unwrapped OpenAI client for `chat.completions.parse` so Completion objects with a populated `parsed` field are not auto-serialized.
- **Upstream dependencies**:
  - Actions/context/CCRA data is fetched from the Global API host configured via `CCGLOBAL_API_BASE_URL` (defaults to `https://ccglobal.openearth.dev` when unset; an empty value does not select the default). Verify the deployed HIAP value in its runtime environment.
  - Router imports require the OpenAI key/model variables and LangSmith project variables listed in `hiap/README.md`, even to browse `/docs`. `hiap/app/main.py` loads `.env`; environment variables can also be supplied directly.
  - Docker startup downloads vector-store collections from `data/vector_stores/` in `S3_BUCKET_NAME` into `hiap/app/runtime_data/vector_stores/` (container path `/app/runtime_data/vector_stores/`). Collections already containing `chroma.sqlite3` are skipped; download failures stop startup. Set `HIAP_SKIP_S3_DOWNLOADS=true` (or `1`) to bypass downloads, or run `python main.py` locally from `hiap/app/`. Features requiring missing stores may have reduced context or fail.
