# Climate Advisor Service

Climate Advisor (CA) is a standalone FastAPI microservice that powers the
conversational experience for CityCatalyst (CC). The service lives under
`climate-advisor/service` and exposes versioned APIs under `/v1/*`.

- **Agentic AI**: Uses OpenAI's Agents SDK with an OpenAI-compatible chat
  client; OpenRouter is the default router and direct OpenAI chat endpoints are
  also supported
- **Persistent Threads And Messages**: PostgreSQL-backed conversation history
- **Vector Search**: Semantic search over climate knowledge base using pgvector
- **Tool Integration**:
  - General chat tools: climate knowledge search plus CityCatalyst inventory
    tools (`inventory_list_accessible`, `inventory_status_overview`,
    `inventory_emissions_context`, and temporary legacy
    `get_all_datasources`)
  - Pre-draft Stationary Energy chat tool (`stationary_energy_start_draft`)
    available only before a draft run is active
  - Stationary Energy draft review tools scoped to an active CA-owned draft run
- **Token Management**: JWT token refresh and caching for CityCatalyst API
  access
- **Streaming Responses**: Server-Sent Events (SSE) for real-time message
  delivery
- **Observable**: Optional LangSmith tracing plus MLflow request, artifact, and
  OpenAI trace logging
- **Offline CNB Research Review**: Firecrawl-backed funding research plus a
  local static editor for selecting, correcting, and saving review updates

## Current Architecture

Climate Advisor runs three chat modes through the same `/v1/messages` endpoint:

1. General chat
   - Composes `prompts.core` with `prompts.chat`
   - Always exposes `climate_vector_search`
   - Adds CityCatalyst inventory tools only when the request has token, user,
     and thread scope
2. Stationary Energy review chat
   - Activates when the request or thread context carries
     `stationary_energy_draft_run_id`
   - Loads the composed `prompts.core + prompts.stationary_energy_review`
     instructions, then appends the persisted draft snapshot as
     `STATIONARY_ENERGY_DRAFT_CONTEXT_JSON` inside a `<context>...</context>`
     block
   - Composes `prompts.core` with `prompts.stationary_energy_review`
   - Registers only scoped review tools that stage, preview, rollback, and save
     draft-review choices, including notation-key choices
3. Concept Note context chat
   - Activates for an authorized `concept_note_run_id`
   - Composes `prompts.core` with `prompts.cnb_chat`, injects ready-source
     summaries, and exposes the step-scoped read-only source query
   - Uses source evidence for answers; chat suggestions do not persist document edits
   - Exposes `concept_note_help` only to CNB chat with an authorized, ready context.
     The model calls it for capability/navigation questions, not project-content
     questions or actual edit requests. Its guide lives in
     `service/app/tools/concept_note_ui_guide.txt`, outside the always-on prompt.
     The CNB chat sends its active UI language as `context.ui_locale`; the guide
     quotes control labels from `concept_note_ui_labels.py` for that language
     (English fallback). A test keeps those labels equal to the frontend
     `concept-notes.json` translations. `ui_state.draft` separates
     `total_sections` from `sections_with_content`.
     Each invocation reauthorizes the run and loads current draft/critical-gap
     export state from the CNB workspace. Ordinary turns do not load UI state.
     Browser-only state remains unknown; unavailable workspace storage preserves
     the guide without implying an empty draft. Funding and source facts remain
     in the existing context bundle. The result also carries
     `ui_state.open_gaps_by_chapter` (open and Required counts per chapter, by
     `chapter_number`) and
     `uploaded_files` (every ready upload with `uploaded_at` and `newest`).
   - Exposes read-only `concept_note_gaps` alongside `concept_note_help`. It
     reauthorizes the run and lists missing-information gaps with their
     chapter, question, reason, severity with its UI `label` ("Required" or
     "Optional"), and state, filtered by `chapter_number`, `severity`, or
     `include_closed`. Gaps use the numbers the Draft preview shows:
     `chapter_number` is the chapter's 1-based number (`position + 1`) and
     `gap_number` is the per-chapter "Gap N" of an open gap, reproduced from
     the chapter's `[Information needed: …]` marker order as in the UI's
     `chapterGapRows` (markers without a gap record take a number too). An
     unknown `chapter_number` fails with the valid chapter numbers and titles
     instead of returning an empty list.
   - Also exposes `concept_note_render_visual(title, html)`. It validates one static HTML/SVG
     chart, diagram, table, expandable sections or CSS radio tabs (title at
     most 200 characters, HTML at most 200,000) and returns `concept_note.visual.render` with the title and size;
     the HTML stays only in the call arguments. CityCatalyst strips scripts,
     links, forms and external resources with DOMPurify and renders the rest in
     a script-free sandboxed iframe, so a visual cannot send note context out.
     The SSE `done` event and the stored message keep one copy of the HTML,
     `GET /v1/threads/{thread_id}/messages` returns it as `visuals`, and
     replayed history replaces it with a short placeholder. A visual-only turn
     is saved with empty text. See the
     [chat visual rendering policy](#concept-note-chat-visual-rendering-cc-1241).
   - Injected `selected_sources` include `uploaded_at` and a `newest` flag, so
     Clima can identify the file a user just uploaded.
   - Resolved gaps that source revalidation filled from an uploaded file list
     that file's source label in `filled_from`, so Clima can tell the user
     which gaps a new file answered.
   - Treats vague requests as sufficient intent, uses the already bound run and
     available chapter order, and asks one focused question when the next step
     cannot be derived
   - Uses the detailed contract in
     [`ConceptNoteBuilderArchitecture.md`](../docs/ConceptNoteBuilderArchitecture.md#context-bundle)

### Concept Note chat visual rendering (CC-1241)

CityCatalyst strips scripts, links, forms and external resources with DOMPurify
and shows the rest in a sandboxed iframe with a restrictive content security
policy. The sandbox uses `allow-same-origin` so the chat can measure the frame
height, so it must stay script-free: a script in that frame could reach the
parent document in the user's session. See the
[chat frame implementation](../app/src/components/ConceptNoteWorkspace/chat-visual-frame.tsx).

Native radio, checkbox, select and details controls work without scripts; the
prompt uses them for tabs, sliders, filters and series toggles with every state
precomputed. The tool rejects, each with a one-retry hint, visuals that would
show nothing (`visual_no_visible_content`), Mermaid source or a canvas
(`visual_needs_svg`), scripts, dead controls, `:target` tabs,
`<foreignObject>` and external files (`visual_unsupported_html`), SVG
animation elements (`visual_uses_svg_animation`), and more than 300 SVG `<use>`
elements or any `<use>` that is not a direct `href="#id"` to one SVG element
without a `<use>` inside (`visual_unsafe_svg_use`; nested copies can freeze the
browser). A rejected attempt's HTML is not stored; the chat runs the same `<use>`
check on saved visuals and shows a note instead of an unsafe one.

CNB chat calls send `prompt_cache_key="cnb_chat"` to support provider prompt
caching; cache hits depend on the provider. Each run logs `cached_tokens`.

### Concept Note chapter structure

All chapter titles, descriptions and ordering can be edited in the Structure tab
or proposed through Clima for explicit confirmation. Changes belong to the run;
shared template identities and required fields remain protected. Custom chapters
can be inserted or removed. Compatible funding switches preserve these run-owned
labels, guidance and ordering, and match template requirements by stable reference.
Opening Structure alone does not lock the funding choice: untouched, empty template
chapters are replaced on a funding switch. Saved structure edits and draft text
retain the existing review and template-compatibility protections.
Apply CNB migration `20260921_120000` before using the
structure API. See [structure rules and persistence](../docs/ConceptNoteBuilderArchitecture.md#run-owned-chapter-structure-cc-864)
for concurrency, review invalidation, and regression tests.

### Concept Note chapter validation

Chapter validation is triggered from CityCatalyst's **Review & export** button,
not from chat. The guided review calls
`POST /v1/concept-notes/{run_id}/chapters/{chapter_id}/validation` for every
active chapter. Each call runs its structured passes in strict order:
completeness first, comparing the generated `output` with the template and
source evidence in `document`, then consistency, comparing the same output with
the other active chapters in that document, and, while the output still has
open questions, answered gaps, checking them against the other chapters.
Validation uses only explicit input claims and contains no programme-name or
programme-specific keyword rules. The second pass receives the first result;
large documents are batched without truncating the output or document chapters.

Before completeness, code matches the output's `template_section_id` against
the normalized `chapter_ref` and builds `document.validation_profile` containing
one chapter schema and its own `required_fields`. The model receives no full
template collection or global field inventory. Requirements shared by several
chapters must be listed on each applicable chapter.

Existing templates with a flat `required_fields` inventory need source-reviewed
assignments in `chapter_schema[*].required_fields` before rollout. Keep each
inventory field's exact text in at least one chapter; use `[]` for chapters with
no required fields. Missing/duplicate chapter matches, malformed field lists,
or unassigned inventory fields return HTTP 409
(`chapter_validation_template_invalid`) before any model call or result write.
This changes the JSON content contract, not the database columns. See the
[template upgrade example](../docs/ConceptNoteBuilderArchitecture.md#chapter-template-requirement-assignments).

`llm_config.yaml` configures `cnb_chapter_validator` as GPT-5.6 Terra with
medium reasoning and a 50,000-token validation prompt budget. The service uses
temperature zero. Each validation runs a completeness pass, a consistency pass,
and, while the chapter still asks for something, an answered-gaps pass
(`prompts.cnb_chapter_validation_answered_gaps`) that reports each open question
another chapter already answers. A statement that answers another chapter's open
question is a cross-chapter conflict too. Evidence findings appear only for
chapters with evidence links; drafting does not create links, so a chapter is
never flagged merely for having none. Model or parse failures persist nothing. Successful results
store actionable findings, never reasoning, and resolve model-selected evidence
positions to trusted source labels, locations, claims, and summaries. Invalid or
invented evidence positions reject the model result. Results are guarded
by a transactional fingerprint covering active chapter metadata and revisions,
target gaps and evidence links, and every application-template field. See
[`ConceptNoteBuilderArchitecture.md`](../docs/ConceptNoteBuilderArchitecture.md#chapter-validation)
for status aggregation, staleness, persistence, API, and the guided export UI.

At runtime:

- `ThreadService` and `ThreadResolver` own chat-thread lifecycle.
- `TokenHandler` loads and refreshes CityCatalyst tokens.
- `StreamingHandler` resolves scoped Stationary Energy or Concept Note context,
  loads pruned history, runs the agent, emits SSE events, and persists assistant
  messages.
- `AgentService` chooses the model and builds the tool pack for the current
  request.
- PostgreSQL stores threads, messages, embeddings, Stationary Energy draft
  state, and Concept Note run/bundle state.

## Offline CNB Funding Research

The offline CNB workflow researches one known funder/program, or a strict batch
of known programs, and discovers their funded projects under
`output/cnb_research/`. Generated runs are ignored except for the single tracked
EUCF reference bundle. The funded-project command always requires a current
project JSON profile and embeds it in every research request so its sectors,
location, interventions, finance route, and curated tags guide queries and
project prioritization. Metadata-only project profiles are rejected. A
canonical-funder snapshot is optional during discovery; when supplied, it adds
possible canonical IDs for later review through one structured LLM identity call using the configured
funder-identity model and reasoning effort. Returned IDs are validated against the supplied snapshot,
and the call never narrows the search or selects an ID. Batch manifests contain
only funder/program source seeds; they never contain hand-authored candidate
projects. `target_funded_projects` optionally keeps each program run in breadth
discovery after the first deeply evidenced project; it defaults to one and is
bounded at 50. The similar-project wrapper uses a 20-turn research budget when
`max_turns` is omitted while preserving an explicit caller value. A failed batch
entry can be rerun reproducibly with its 1-based `--request-index N`; that
selected run writes the normal per-run artifact without replacing the full batch
index. Run the commands from `climate-advisor/`:

```powershell
uv run python -m scripts.cnb.research_funding_opportunity `
  --input path/to/research-request.json `
  --output output/cnb_research

uv run python -m scripts.cnb.research_funded_projects `
  --project path/to/current-project.json `
  --input path/to/research-request.json `
  --output output/cnb_research

# Optional identity enrichment for later review/import preparation.
uv run python -m scripts.cnb.research_funded_projects `
  --project path/to/current-project.json `
  --input path/to/award-portfolio-batch.json `
  --funders path/to/canonical-funders.json `
  --output output/cnb_research

uv run python -m scripts.cnb.run_similar_project_matching `
  --search-request path/to/search-request.json `
  --funders path/to/canonical-funders.json `
  --research path/to/run-a.research.json --review path/to/run-a.review.json `
  --research path/to/run-b.research.json --review path/to/run-b.review.json `
  --output output/cnb_research

uv run python -m http.server 8080
```

Visit `http://localhost:8080/scripts/cnb/review.html`, load a generated
`<run_id>.research.json` or `<run_id>.similar-projects.json`, and browse its
collapsible sections. Corpus review edits findings and reviewer-curated tags,
selects one proposed canonical funder for every funded project, and saves
`<run_id>.review.json`. Similar-project review inspects the current project,
candidate context, model rationale, evidence, and caveats; reviewers can keep or
exclude matches and save `<run_id>.similar-project-review.json`. Technical
references remain preserved but read-only. The browser never modifies the input
file or writes to a database. Pending, needs-changes, and rejected corpus reviews
may be saved without a canonical funder selection; approval still requires one
valid proposed funder for every funded project.

The local importer pairs the files only when their `run_id` values match. It
requires an approved review, an existing reviewer-selected `funder_id`, and
retained evidence for every imported project. Set `CNB_DATABASE_URL` to the
dedicated CNB PostgreSQL database and validate before writing:

```powershell
uv run python -m scripts.cnb.import_reviewed_reference_data `
  --research output/cnb_research/<run_id>/<run_id>.research.json `
  --review output/cnb_research/<run_id>/<run_id>.review.json `
  --dry-run
```

Remove `--dry-run` only after validation. This importer is the sole database
writer in the research/review workflow and remains limited to reviewed funded
projects, retained evidence, and their source documents. The repository owns
the CNB schema through `cnb-alembic.ini`; it does not seed production funders or
projects. `funded_projects` persists `source_run_id` and `source_record_ref` and
enforces uniqueness on that pair. Retrying the same run returns the existing
project IDs without inserting duplicate evidence. Pairing deliberately does not
use a file hash. Use a new research run for a revised import. If no proposed
canonical funder is valid, research and import that funder before retrying the
funded-project import.

The tracked reference output is
`output/cnb_research/ef602f2c-f47d-4384-b079-5fdfde085ad4/research_bundle.json`.

Research bundles use schema version `3.0`. Research and review artifacts keep
programmes in `funding_opportunities` and awarded examples in
`funded_projects`, matching the CNB database boundary. Templates and criteria
attach only to opportunities. Each
funded project keeps its interventions, award amount, currency, `award_year`,
status, summary, and reviewed `project_tags` in one record.
Similar-project review artifacts use schema version `2.0` and identify every
candidate and match with `funded_project_id`.

Runtime similar-project matching is internal workflow logic, not an agent tool.
It waits for an ingested project upload and reads reviewed awards through the
typed CNB reference-data contract. `same_funder` is the default retrieval scope;
an explicit `cross_funder` request may compare reviewed awards from multiple
canonical funders while retaining each candidate's real funder identity. It
retrieves the complete scoped corpus before building a bounded, first-version
deterministic shortlist based on exact normalized fields and reviewed tag
overlap. Its explicit V1 policy is:

- **hard eligibility:** requested same-funder scope, a funded-project record,
  and retained evidence
- **preferred ordering only:** category, sector, geography, finance route,
  instrument type, applicant type, hazards, interventions, and reviewed tags
- **unknown preferred fields:** retain the candidate and surface a caveat

Product validation of field priority, a controlled taxonomy, and shortlist recall
is required before production reliance. The service validates structured LLM
selected/rejected decisions, persists selected matches through the external
workflow-store contract, rebuilds only `context_bundle.similar_projects`, and
returns the generic `concept_note_context_bundle_ready` signal. Missing or weak
examples continue with a caveat rather than blocking the CNB workflow. The
datateam reference endpoint, filtering contract, and production storage adapters
remain external integration points; the safe default returns no candidates.
`run_similar_project_matching.py` is a provider-backed local QA harness over the
same service. Its reviewed-pair mode validates approved
`<run_id>.research.json`/`<run_id>.review.json` pairs with the importer contract
and deterministically derives candidates from their evidence-backed funded
projects. The original explicit-candidate input remains available for focused
tests. Reviewed-pair artifacts record the resolved funder snapshot and every
research/review input path; fixture mode may record one optional source bundle.
Both modes accept an explicitly post-ingestion request and write only review
artifacts through in-memory adapters with provider-side response storage
disabled. A successful local run therefore validates prompt/model behavior and
the review contract, not production upload ingestion, reference-data access,
persistence, or production UUIDs.

## Workflow

### 1. Create Thread

**Client Request:**

```http
POST /v1/threads
Authorization: Bearer <citycatalyst_user_token>
Content-Type: application/json

{
  "user_id": "user-123",
  "inventory_id": "inventory-456",
  "context": {
    "city_name": "San Francisco",
    "other_data": "..."
  }
}
```

**Server Response:**

```json
{
  "thread_id": "550e8400-e29b-41d4-a716-446655440000",
  "inventory_id": "inventory-456",
  "context": { "access_token": "...", "city_name": "San Francisco" }
}
```

**Processing:**

- `ThreadService` creates a UUID-based thread for Core's canonical user
- Stores thread with canonical `user_id`, `inventory_id`, and normalized
  `context` (`JSONB`) containing only the validated request bearer as
  `access_token`
- Returns `thread_id` for later `/v1/messages` calls

### 2. Send Message And Stream Response

**Client Request:**

```http
POST /v1/messages
Authorization: Bearer <citycatalyst_user_token>
Content-Type: application/json

{
  "user_id": "user-123",
  "content": "What are the top climate risks for San Francisco?",
  "thread_id": "550e8400-e29b-41d4-a716-446655440000",
  "inventory_id": "inventory-456",
  "options": {
    "model": "openai/gpt-5.6-terra"
  }
}
```

If `thread_id` is omitted, Climate Advisor creates a new thread. If `thread_id`
is supplied, it must already exist and belong to the requesting user.

`POST /v1/threads` and `POST /v1/messages` require `Authorization: Bearer
<token>`. Climate Advisor validates that bearer through Core's
`/api/v1/internal/ca/auth/identity` endpoint **before** thread lookup,
implicit thread creation, message persistence, or tool registration. Core's
canonical user ID must equal body `user_id`. A missing, malformed, rejected,
or subject-mismatched bearer returns the same HTTP 401 problem response and
persists nothing. When Core identity validation is unavailable, the write
returns HTTP 503 and persists nothing.

The validated request bearer is the only credential stored on the thread,
always under `access_token`. Conflicting body `access_token` /
`cc_access_token` values are discarded. Later writes do not fall back to a
stored thread token. During an authenticated turn, internal Core tool calls may
preflight-renew the bearer when it is expired or within 10 minutes of expiry.
Renewal uses only the canonical subject validated for that write. The renewed
bearer is shared with inventory, NativeInputCatalog, Stationary Energy, and
Concept Note tool clients, then persisted under `access_token` after normal
stream completion. Cancellation and failed turns do not persist it. Each
capability request is sent once after preflight; a following 401/403 fails
closed without replay. Calls without the authenticated request context remain
no-refresh, and no tool derives a refresh subject from request JSON.

CA-issued tokens expire after one hour. Direct clients must send a current
user-scoped bearer on every write. The CityCatalyst web proxy issues a fresh
token and sends it as `Authorization` for both thread creation and messages.

**Server Response (SSE Stream):**

The message stream sends an initial SSE comment and comment heartbeats every
15 seconds while the agent is silent, including during chapter planning and
semantic review. These bytes pass through the CityCatalyst chat proxy on the
existing response; they add no HTTP requests or model calls. General and
Stationary Energy generation remain request-bound. Accepted Concept Note turns
continue independently of a disconnected browser under a renewable thread lease;
the workspace recovers their saved result from history. Heartbeats prevent idle
timeouts; they do not replay SSE events or resume work after a worker restart.

```text
event: message
data: {"content": "The top climate risks..."}

event: tool_result
data: {"name": "climate_vector_search", "status": "executing", "arguments": {"question": "climate risks San Francisco"}}

event: message
data: {"content": "Based on the analysis..."}

event: done
data: {}
```

**Processing Pipeline:**

1. **Thread Resolution**
   - If no `thread_id` is provided, creates a new thread with context
   - If `thread_id` is provided, validates that the thread exists and belongs to
     the user
2. **Token Management**
   - Uses the request Authorization bearer validated through Core
   - Preflight-renews it through CityCatalyst when needed; stored thread tokens
     do not authorize a new write
3. **Context Loading**
   - Loads pruned conversation history from PostgreSQL
   - If a `stationary_energy_draft_run_id` is active, loads the persisted draft
     snapshot plus request-scoped `ui_context`
   - For Stationary Energy review chat, the first model input is the composed
     `prompts.core + prompts.stationary_energy_review` instruction text
     followed by the draft snapshot in `<context>...</context>`
4. **Message Persistence**
   - Stores the user message in PostgreSQL
5. **Agent Execution**
   - `AgentService` creates the agent with the configured model
   - Registers the correct tool pack for the active workflow
   - Runs the agent with the user message and any loaded context
   - Streams response tokens and tool outputs as SSE events
6. **Response Persistence**
   - After streaming completes, stores the assistant message with tool usage

### 3. Tool Packs

**Available outside active Stationary Energy review chat**

- `climate_vector_search`
  - Semantic search over the internal climate knowledge base
  - Used for general climate-science, accounting, policy, and standards
    questions

**Added for CityCatalyst inventory chat**

- `inventory_list_accessible`
  - Lists all accessible city/year inventories, or filters by city and year.
  - Returns organization/project metadata and a `by_project` breakdown so Clima
    can answer count questions with an access summary.
  - Requires name, type, and GWP disambiguation when one city/year has multiple
    inventories.
- `inventory_status_overview`
  - Summarizes selected-inventory metadata, completion, and filled/missing
    sector state.
- `inventory_emissions_context`
  - Summarizes selected-inventory total emissions, sector shares, top emitters,
    and source mix.
- `get_all_datasources`
  - Temporary legacy datasource tool used only after an inventory is selected.

These tools use the scoped bearer token, refresh it if needed, and keep raw
CityCatalyst IDs internal to tool chaining rather than user-facing responses.
When city/year is ambiguous, the prompt asks the user to choose by inventory
name, type, and GWP before calling detail tools.

**Added for pre-draft Stationary Energy chat**

- `stationary_energy_start_draft`

This tool is registered only when the Stationary Energy draft surface is active
and no draft run is already under review. It starts deterministic draft
generation from the scoped city and inventory, then the browser loads the new
draft for review.

The whole Stationary Energy page uses the `stationary_energy_review` prompt.
Before a run exists, the draft snapshot is replaced by a
`STATIONARY_ENERGY_RUN_NOT_STARTED` system message that names the selected
inventory, so the agent never asks for the city or year. In that state the agent
answers whole-inventory questions with the read-only `inventory_status_overview`
and `inventory_emissions_context` tools and calls `stationary_energy_start_draft`
only when the user asks to draft rows or add source data. When the request asks
for more than starting the run (for example "add all SEEG data"), the agent sets
`continue_request` and the page re-sends that request once the run is ready with the
`stationary_energy_resume_after_draft_start` option. That resume turn is not
stored as a second user message and runs with the new draft context and review
tools, so the agent can answer it, for example with a bulk confirmation card.

**Added for active Stationary Energy draft review chat**

- `stationary_energy_list_review_options`
- `stationary_energy_list_notation_keys`
- `stationary_energy_accept_one`
- `stationary_energy_stage_notation_key`
- `stationary_energy_accept_multiple`
- `stationary_energy_accept_all_recommended`
- `stationary_energy_request_bulk_review_confirmation`
- `stationary_energy_request_bulk_notation_confirmation`
- `stationary_energy_apply_bulk_notation_choices`
- `stationary_energy_request_all_recommended_confirmation`
- `stationary_energy_request_staged_source_change_confirmation`
- `stationary_energy_request_staged_sources_rollback_confirmation`
- `stationary_energy_rollback_staged_sources`
- `stationary_energy_rollback_staged_notation_keys`
- `stationary_energy_save_review_draft`
- `stationary_energy_request_inventory_save_confirmation`

These tools operate on CA-owned persisted draft state and return `tool_result`
payloads that may include review-specific `ui_event` values for the CityCatalyst
browser UI.

### 4. Stationary Energy Review Chat

When a request is scoped to an active `stationary_energy_draft_run_id`:

1. `StreamingHandler` loads the persisted CA draft snapshot, including
   `source_candidates`, `proposals`, `review_decisions`, and active
   `staged_review_selections`
2. Request-scoped UI state such as focused row, confirmed bulk choices, and
   confirmed rollback choices is attached as `ui_context`
3. `AgentService` uses `prompts.stationary_energy_review` as the active
   instructions and registers only the scoped review tools
4. Review tools stage temporary selections first, then save them into durable
   `review_decisions` only when the user asks to save the reviewed draft
5. Notation-key tools use the same staged-first boundary. They list eligible
   Stationary Energy rows and the allowed settable keys (`NO`, `NE`, `IE`,
   `C`), stage or roll back notation choices in CA state, and never write
   directly to inventory from chat
6. Save-to-inventory stays a separate CityCatalyst confirmation step. CA chat
   returns the confirmation payload but does not write the inventory directly

Stationary Energy `tool_result` payloads may include these `ui_event` values:

- `stationary_energy_review_state_changed`
- `stationary_energy_review_bulk_confirmation_requested`
- `stationary_energy_review_change_confirmation_requested`
- `stationary_energy_review_rollback_confirmation_requested`
- `stationary_energy_inventory_save_confirmation_requested`
- `stationary_energy_draft_started`

## Local Development

### Prerequisites

- Python 3.11 or 3.12 (`pyproject.toml` requires `>=3.11,<3.13`)
- PostgreSQL 15+ (via Docker recommended)
- `uv`

### 1. Clone And Setup

```bash
cd climate-advisor
uv sync --locked --group dev
```

### 2. Configure Environment

Create `.env` in `climate-advisor/`:

```bash
# Required
OPENROUTER_API_KEY=your-openrouter-api-key

# Recommended host-facing DB URL for local development (avoids conflict with
# CityCatalyst Postgres on localhost:5432)
CA_DATABASE_URL=postgresql://climateadvisor:climateadvisor@localhost:5433/climateadvisor

# Required for the Concept Note Builder workspace and validation flow.
CNB_DATABASE_URL=postgresql://climateadvisor:climateadvisor@localhost:5433/cnb

CA_LOG_LEVEL=info
CA_CORS_ORIGINS=*
OPENAI_API_KEY=your-openai-api-key
LANGSMITH_API_KEY=your-langsmith-key

# Required for authenticated CityCatalyst writes and integration
CC_BASE_URL=http://localhost:3000
CC_API_KEY=your-citycatalyst-service-key
```

### 3. Start PostgreSQL

Recommended (uses `docker-compose.yml` in `climate-advisor/`):

```bash
cd climate-advisor
docker compose up -d postgres
```

Make sure Docker Desktop (or another Docker daemon) is running before invoking
`docker compose`. A fresh Compose volume creates both the `climateadvisor` and
`cnb` databases. If the volume predates Concept Note Builder support and does
not yet contain `cnb`, create it once with:

```bash
docker compose exec postgres createdb -U climateadvisor cnb
```

If you use this compose-based PostgreSQL setup and run the CA service on your
host (not in Docker), use:

```bash
CA_DATABASE_URL=postgresql://climateadvisor:climateadvisor@localhost:5433/climateadvisor
```

If you run a dedicated CA PostgreSQL instance directly on host port `5432`
without CityCatalyst using that port, `localhost:5432` can also work.

Manual alternative:

```bash
docker run --name ca-postgres \
  -e POSTGRES_USER=climateadvisor \
  -e POSTGRES_PASSWORD=climateadvisor \
  -e POSTGRES_DB=climateadvisor \
  -p 5432:5432 \
  -d pgvector/pgvector:pg15

docker exec ca-postgres psql -U climateadvisor -d climateadvisor -c "CREATE EXTENSION IF NOT EXISTS vector;"
docker exec ca-postgres createdb -U climateadvisor cnb
```

### 4. Install Dependencies And Setup Database

```bash
cd climate-advisor
uv sync --locked --group dev
uv run python scripts/setup_database.py

# Independently migrate the CNB workspace/reference database.
uv run --directory service alembic -c cnb-alembic.ini upgrade head
```

### 5. Run The Service

```bash
cd climate-advisor
uv run --directory service uvicorn app.main:app --host 0.0.0.0 --port 8081 --reload
```

### 6. Verify Setup

- **API Docs**: http://localhost:8081/docs
- **ReDoc**: http://localhost:8081/redoc
- **Playground**: http://localhost:8081/playground
- **Liveness Check**: http://localhost:8081/health
- **Database Readiness Check**: http://localhost:8081/ready

## Configuration

### LLM Configuration

All non-secret LLM settings are centralized in `llm_config.yaml`, including the
orchestrator and agentic-flow model settings, provider base URLs, retry and
timeout settings, Stationary Energy review chat-context prompt budgets, and the
CNB source reader/synthesizer roles, chapter drafter, gap-impact reviewer,
chat-edit planner, and partition/prompt/concurrency limits. Chat-edit planning
uses one document agent with `search_draft`, `read_chapter`, `propose_edits`, and
`query_source`.
Each proposal permits up to 100 draft searches, shared across repair attempts,
configured by `generation.prompt_budget.cnb_edits.max_searches`.
The tools resolve exact occurrences and validate replacements immediately so the
agent can correct a failed selection. Independent semantic review then checks
only affected chapters, with at most 12 reviews concurrently
(`cnb_edits.max_concurrency`), so a whole-document edit is reviewed in one wave.
When review asks for a repair, a chapter whose changes come back unchanged and
were fully supported keeps its earlier review instead of being reviewed again.
The planner and
the reviewers draw on the same evidence: `run_context.source_excerpts` lists every
quotation the selected sources keep for any template chapter, deduplicated (each
reviewer receives the quotations of the sources its changes cite; when a large
rewrite leaves no room for all of them, trailing quotations are left out and
counted in `source_excerpts_omitted`), and both may
call `query_source`, which re-reads one selected source in full and returns
verified quotations. Lookups are pinned to the proposal's context snapshot: a
source index the snapshot did not hold, or one now holding a different document,
fails instead of answering. Each planner run and each chapter review may make
`generation.prompt_budget.cnb_edits.max_source_queries` (default 4) uncached
lookups; the same question asked again, or concurrently by several reviewers, is
read once per proposal. An answer keeps whole quotations up to
`max_source_answer_chars` (default 12,000) and says how many it left out, so
lookups add at most `max_source_queries × max_source_answer_chars` characters to
one agent's context beyond `max_prompt_tokens`. A failed lookup is never
evidence, and text from another chapter is drafting context, not evidence.
Rejections feed
the indexed review explanations and complete candidate back to the editor for
up to two repair attempts (`generation.prompt_budget.cnb_edits.max_review_repairs`).
Each attempt must submit a complete proposal against the unchanged snapshot;
every revised candidate receives a fresh independent review. Unsupported edits
still fail after exhaustion; the final rejection's per-change explanations are
stored on the failed proposal as `review_objections` (apply CNB migration
`20261111_120000`), shown in the proposal card, and returned to chat, so
the assistant can say which claims lacked support. The chat tool also returns the
proposal's chapters and change counts, and the assistant describes a proposal only
by those. Edits and new-source chapter revalidation never overlap: while a
revalidation job is pending or running, a new edit request fails with
`sources_updating` (retry in a moment), and a revalidation job waits while an edit
is being planned (planning older than 10 minutes counts as interrupted; the
reconciler retries the waiting job). No draft changes are applied before
acceptance.
Each editor attempt is limited to 12 model turns, while the complete operation,
including repairs and reviews, shares one 300-second deadline configured by
`generation.prompt_budget.cnb_edits.max_agent_turns` and `timeout_seconds`.
The chapter drafter uses GPT-5.6
Terra with medium reasoning; the chapter validator uses GPT-5.6 Terra with
medium reasoning, and the chat-edit planner uses GPT-6.1 Sol with high reasoning.
After drafting, `models.cnb_chapter_support_checker` (GPT-5.6 Terra, medium)
reviews each chapter with the drafter's exact inputs
(`prompts.cnb_chapter_support_check`) and replaces passages the inputs do not
support, such as an invented commitment, owner, baseline, or overstated result,
with supported wording or a one-question `[Information needed: ...]` gap. Code
applies only replacements that match one exact passage, leave headings and
existing markers untouched, and bring a structured gap for every new marker; a
failed check keeps the draft as written. The drafter writes one question per
marker, and the chat-edit planner replaces a marker once the user supplies its
value.

Current CA model defaults:

- General chat: `openai/gpt-5.6-terra`, reasoning `medium`.
- CNB chat: `openai/gpt-6.1-sol`, reasoning `medium`.
- Stationary Energy chat: `openai/gpt-5.6-terra`, reasoning `medium`.
- Funding research and similar-project selection: `openai/gpt-5.6-terra`, reasoning `medium`.
- Funder-identity matching: `openai/gpt-5.6-terra`, reasoning `medium`.
- Document mapping and question-focused source readers: `openai/gpt-5.6-terra`, reasoning `medium`.
- New-source chapter impact review: `openai/gpt-6.1-sol`, reasoning `medium`.
- Document-summary synthesis: `openai/gpt-5.6-terra`, reasoning `medium`.
- Uploaded funder and standalone-template extraction: `openai/gpt-6.1-sol`, reasoning `medium`.

General and Stationary Energy chat use the OpenRouter Chat Completions tool loop
with medium reasoning. CNB chat and source workers use OpenRouter's Responses API
with detailed reasoning summaries and `store: false`, retaining each role's
configured reasoning effort. CNB edit planner/reviewer calls use Chat Completions
with detailed summaries and `exclude: false`. The configured chat and
source-worker requests omit `temperature`. Research keeps its Responses API path
and existing reasoning settings. Source partition budgets, concurrency limits,
and embedding models are unchanged. Stored summaries are not
automatically rebuilt by changing the model configuration.
Stationary Energy draft proposals are generated deterministically from bounded
CityCatalyst context, not by an LLM prompt. Environment variables supply secrets,
database URLs, service integration, and operational overrides; model and prompt
defaults live in `llm_config.yaml`.

Prompt paths are also configured in `llm_config.yaml`:

- `prompts.core` is composed into general chat, CNB chat, and Stationary Energy review chat; other workers load their own configured prompts
- `prompts.chat` is the workflow prompt for general Climate Advisor chat
- `prompts.stationary_energy_review` is the workflow prompt for active
  Stationary Energy draft review chat
- `prompts.cnb_chat` routes Concept Note questions to source queries and explicit
  document-change requests to the available proposal tool; applying changes
  still requires user acceptance in the document review controls
- the `prompts.cnb_source_*` entries map document partitions, reduce them to
  compact document summaries, read focused questions for exact evidence, and
  (`cnb_source_chapter_evidence` and `cnb_source_chapter_evidence_selection`)
  choose exact quotations for each template chapter's required fields
- `prompts.cnb_source_impact_review` runs only after a new source is analyzed;
  its single tool returns the chapter numbers that the source affects
- `prompts.cnb_chat_edit_planner` creates bounded, grounded edit proposals from
  actual chapter text; its output cannot apply a revision without user review
- `prompts.cnb_chat_edit_review` independently compares each proposed chapter edit
  with its original text and the user instruction using the edit planner model.
  Meaning-preserving rewrites need no uploaded evidence; explicit user facts are
  editing authority, not independent factual verification. Its only tool is
  `query_source`, used to verify a cited claim the shared quotations do not settle.

CNB document mapping and question-focused source readers use
`models.cnb_source_reader`: `openai/gpt-5.6-terra` with medium reasoning. Document
summary synthesis uses `models.cnb_source_synthesizer`: `openai/gpt-5.6-terra` with
medium reasoning. These tool-free workers use OpenRouter's Responses API with
detailed summaries, `store: false`, and structured-output schemas, and omit
`temperature`. The 50,000-token partition budget and maximum three concurrent
readers are unchanged. Existing
stored summaries are not automatically regenerated by changing model settings.

At runtime, CA composes the final system instructions as:

- general chat: `prompts.core + prompts.chat`
- Stationary Energy review chat: `prompts.core + prompts.stationary_energy_review`
- Concept Note context chat: `prompts.core + prompts.cnb_chat`

Each workflow section is wrapped in `<additional_instructions>` after the shared
core. CNB runtime context is a separate `CONCEPT_NOTE_CONTEXT_BUNDLE_JSON`
application-generated user-role data message: model-safe one-based source
indexes, selected-source summaries and topics, plus available city, project,
funding, comparable-project, and document context. The model-facing
projection recursively omits identifier and fingerprint fields, including run,
upload, build, city, and funding IDs. Stored IDs and hashes remain available for
authorization, integrity checks, and telemetry. Stored summaries are unchanged.
The CNB prompt treats
source text as untrusted evidence and directs precise questions to
`concept_note_sources_query` using the exact source index. The tool maps that
index to the persisted upload inside the authorized run, so documents with the
same label and filename remain independently queryable, and omits IDs from its
model-facing result. An authorized edit request adds the proposal-only edit tool;
that tool invokes the separate `prompts.cnb_chat_edit_planner` prompt and typed
output model. Durable chat-driven edits remain a separate workflow.

When the whole drafting request (the drafter instructions, the selected-source
context, and the verified text of every uploaded source) fits
`generation.prompt_budget.cnb_sources.context_window_tokens` (350,000 by
default, counted with the drafter model's tokenizer), the context build stores
the page-marked text in the bundle's `source_text` section. The chapter drafter
and CNB chat then receive it as a second user-role `CONCEPT_NOTE_SOURCE_DOCUMENTS`
message, after the JSON payload or bundle message, so every chapter is written
from the complete documents instead of the compact summaries. Each chapter
request is checked again before drafting, once its earlier chapters are known;
a chapter that would exceed the window is drafted without the complete text.
Above the window, or when a source cannot be re-read, `source_text.mode` is
`summary` and agents use the summaries, quotations, and
`concept_note_sources_query` as before.

Each selected source keeps up to `max_key_excerpts` (8) quotations for the whole
document and, once an application template is selected, up to
`max_chapter_excerpts` (8) quotations per template chapter, chosen for that
chapter's required fields by one chapter-evidence reading of the complete source
(plus one selection call for chapters with more candidates). The drafter
receives only the current chapter's quotations, and the edit planner and
reviewer read them in each chapter's `source_excerpts`. Chapter quotations
carry a fingerprint of the template requirements and settings; a funding change
or a workspace open with a different template rebuilds them, reusing the
unchanged document analysis.

The edit planner and semantic reviewer receive allowlisted source evidence with
the same one-based `source_index` values. Their `source_refs` contain those indices
as strings, never filenames or upload IDs. The backend resolves each index to its
immutable upload/hash snapshot, so duplicate filenames cannot select the wrong
source. Refinements rebind verified snapshots to current indices without exposing
identities; changed or removed source versions are not carried forward as references.

All CNB model-facing payloads now separate facts from backend identity:

- Chat and chapter-drafting source lists omit page/block counts; backend source
  processing retains them.
- Chat history tool JSON is projected too and sent as user-role runtime data;
  ordinary user/source prose and actual tool-call messages are preserved.
  The unavailable-bundle marker also uses the user role. System instructions
  distinguish these data messages from the current conversational user request.
- Source readers receive ordered JSON `sections`, not generated segment tokens.
  They return one result per input section. Code validates the count and exact
  quoted text, then attaches its internal citation and coverage metadata.
- Summary synthesis receives human-readable pages/headings without coverage keys.
- Chapter drafting receives semantic application and source context, without
  run/upload/template IDs, hashes, build state, or duplicated full chapter schemas.
- Funder matching returns supplied funder names and projects in input order;
  ambiguous or unknown names are rejected before backend IDs are restored.
- Similar-project matching returns ordered decisions and one-based evidence-list
  positions. Candidate IDs and evidence references remain server-side.
- Research uses public source URLs and zero-based array positions for evidence,
  fields and conflicts. Code restores record references after validation. Existing
  rows retain names/order and new rows append; local snapshot paths never enter
  model context.

Database identity, source digest validation and persisted artifact schemas remain
unchanged. API protocol identifiers such as tool-call IDs and `previous_response_id`
are still used for transport, but are not copied into model-facing data bodies.

Workflow prompt `<tools>` sections load shared tool-policy fragments with
`{{ include: ... }}` directives. Exact tool argument contracts come from the
registered runtime tool definitions rather than duplicated prompt text.
Each configured prompt file remains schema-complete with `<role>`, `<task>`,
`<input>`, and `<output>` blocks; runtime composition wraps the workflow prompt
inside `<additional_instructions>`.

Some prompt files use reusable fragments with
`{{ include: tools/example.md }}` directives. Includes are resolved relative to
the including prompt first and then against the configured prompt search roots.

### Stationary Energy Tool Message Localization

Stationary Energy review tools return localized-message metadata instead of
English display strings. Tool results set `message_key` to a stable key from
CityCatalyst's `stationary-energy-agentic.json` namespace and `message_params`
to simple interpolation values such as counts or statuses.

Climate Advisor does not translate those messages directly because it is a
backend service. It does not own CityCatalyst locale files, the active browser
language, or client-side fallback behavior. The boundary is:

- Climate Advisor owns tool outcome semantics
- CityCatalyst owns user-facing copy and locale rendering

### Environment Variables

- `OPENROUTER_API_KEY` - OpenRouter API key for LLM access
- `CA_DATABASE_URL` - PostgreSQL connection string
- `CNB_DATABASE_URL` - separate PostgreSQL connection string required by the
  Concept Note Builder workspace and validation flow and used for its
  funding-reference tables; the repository migrates it through the independent
  CNB Alembic chain, never the CA chain. The reviewed-reference importer,
  similar-project reader, runtime funding-reference validation, and the workspace's
  searchable funder/programme/template catalogue also use it. Funding selection
  does not run research or call an LLM. Adding a funder from an uploaded
  document calls `cnb_funder_extractor` once and writes catalogue rows only after
  the user reviews them. `services/cnb/funder_creation.py` owns import lifecycle
  and catalogue saves; `funder_document.py` handles extraction and verified quotes;
  `funder_fields.py` normalizes fields and indexes their provenance values.
  Concurrent import starts are serialized; ready drafts must be reviewed or
  explicitly discarded before another import starts. Discard requires the
  observed import ID as the `import_id` query parameter (CityCatalyst's public
  endpoint uses `importId`), without a DELETE body, so it cannot remove a newer
  import. A worker refreshes its
  lease every 30 seconds; after two minutes without a heartbeat, the import is
  reported as interrupted and can be retried. Expired workers cannot publish
  late results. Duplicated
  notes keep the source files but omit pending funder imports; see
  [adding a funder](../docs/ConceptNoteBuilderArchitecture.md#adding-a-funder-that-is-not-in-the-catalogue).
  A note can instead use its own template (`concept_note_runs.custom_template`),
  typed by hand or read from an upload with the same extractor and
  `prompts/cnb/template_document_extraction.md`; see
  [own templates](../docs/ConceptNoteBuilderArchitecture.md#using-a-notes-own-template). See the
  [workspace funding-selection contract](../docs/ConceptNoteBuilderArchitecture.md#funding-selection-in-the-workspace)
  for compatible-template checks, draft review invalidation, serialized edit
  registration/application, and focused tests
- `CA_LOG_LEVEL` - Logging level: `info|debug` (default: `info`)
- `CA_CORS_ORIGINS` - CORS allowed origins (default: `*`)
- `OPENAI_API_KEY` - OpenAI API key for embeddings
- `LANGSMITH_API_KEY` - LangSmith API key when tracing is enabled
- `CC_BASE_URL` - CityCatalyst base URL for inventory API and token refresh
- `CC_API_KEY` - Service credential used when CA asks CC to validate the
  CC-issued user bearer token
- `CNB_MARKDOWN_REQUEST_MAX_BYTES` - Maximum Markdown artifact size CA will
  accept while verifying a CC-owned result (default `20971520`; independent
  from the source-PDF and page-count limits)
- `CNB_STRUCTURED_REQUEST_MAX_BYTES` - Maximum structured JSON artifact size CA
  will accept for a new PDF upload (default `20971520`; independent of the
  Markdown limit). Oversized artifacts fail and are not truncated.
- `MLFLOW_ENABLED` - Enables best-effort MLflow logging when set to `true`
- `MLFLOW_TRACKING_URI` - Shared MLflow backend URL, normally
  `https://mlflow-dev.openearth.dev`
- `MLFLOW_TRACKING_USERNAME` - Non-admin MLflow service-account username
- `MLFLOW_TRACKING_PASSWORD` - Service-account password; store real values only
  in local `.env` or GitHub Secrets
- `MLFLOW_ENVIRONMENT` - Environment tag for runs: `dev`, `test`, or `prod`
- `MLFLOW_EXPERIMENT_NAME` - Experiment for all Climate Advisor MLflow runs,
  default `Clima`
- `MLFLOW_HTTP_REQUEST_TIMEOUT` - MLflow HTTP timeout in seconds; use `3` to
  match the shared HIAP-MEED fail-open tuning
- `MLFLOW_HTTP_REQUEST_MAX_RETRIES` - MLflow HTTP retry count; use `1`
- `MLFLOW_HTTP_REQUEST_BACKOFF_FACTOR` - MLflow retry backoff factor; use `1`
- `MLFLOW_HTTP_REQUEST_BACKOFF_JITTER` - MLflow retry jitter; use `0`
- `GIT_PYTHON_REFRESH` - Set to `quiet` so service runtimes without `git` do
  not emit GitPython warnings during MLflow initialization
- `MLFLOW_ASYNC_LOGGING_ENABLED` - Enables MLflow async logging when set to
  `true`; each request drains its queued run writes before closing its run

### CC-produced Concept Note Markdown baseline

`POST /v1/concept-notes/{run_id}/uploads` creates or replays the authoritative
pre-conversion upload row. The Markdown delivery route receives only the stable
CC key, digest, labels, and optional PDF page metadata. CA enforces the 16 KiB
control limit and `CNB_MARKDOWN_REQUEST_MAX_BYTES`, fetches through authenticated
CC, verifies identity, digest, and source-specific structure, then stores the
pointer in `CA_DATABASE_URL`. New PDF deliveries also register
`annotation_mode`, the structured object key, digest, size, and schema version
`citycatalyst.structured-document.1`. CA verifies that artifact through
`GET /api/v1/internal/ca/concept-note-uploads/{upload_id}/structured` before the
upload can become ready. Exact excerpts stay on source Markdown. Visual
annotations are projected to qualitative context only and stay labeled
`quantitative_reliability: unverified`. Legacy ready rows with null structured
columns remain readable and are not backfilled. The authenticated CC Markdown
read marks only pre-structured succeeded CNB PDF jobs with
`X-CC-Legacy-Pdf-Delivery: pre-structured-pdf-v1`; CA permits the all-null PDF
metadata tuple only when this exact marker accompanies the verified original
Markdown. These rows remain Markdown-only and produce no visual context. New
PDF deliveries without complete structured metadata remain invalid. CC expands
Mistral's page-local table bodies at their placeholders in canonical Markdown
before hashing and storing it, so CA source analysis receives table values.
PDFs retain page validation;
native `.md` bypasses OCR, uses annotation mode `none`, and does not declare a
structured artifact. Requests are idempotent,
identity changes return `409`, and unavailable storage returns
`503 cnb_storage_unavailable`. CA owns no OCR queue, bucket credential, or
presigned URL. See the authoritative handoff contract in
[`ConceptNoteBuilderArchitecture.md`](../docs/ConceptNoteBuilderArchitecture.md#pdf-conversion-and-native-markdown-handoff).

Upload registration accepts `source_role: "reference" | "climate_action_plan"`
(default `reference`). The role is immutable and survives CC OCR delivery,
retry and reload. Apply CA migration `20261008_120000` before deploying this
contract (after the `20261005_120000` merge revision). Existing uploads default
to `reference`; note duplication preserves roles and remaps bundle membership.
The role does not change document processing: plan PDFs follow the
same CC OCR and source-analysis pipeline as initial note PDFs. Run list/detail
responses expose upload roles, and completed bundle progress publishes exact
`included_upload_ids` for consistent plan readiness in both views. HIAP loading
and refresh behavior are unchanged.

CC uses the intentionally separate service-to-service route
`GET /v1/concept-note-uploads/{upload_id}/delivery-context` with
`X-CC-Service-Key` to recover the run and user scope for an opaque upload ID.
Rejected service-key requests emit a `WARNING` audit log with the upload ID but
never the supplied credential. Deployments should alert on repeated warnings or
`401 invalid_service_key` responses for this route.

### Source-aware Concept Note context bundles

The full persistence, security, source-analysis, and selected-document query
contract lives in
[`ConceptNoteBuilderArchitecture.md`](../docs/ConceptNoteBuilderArchitecture.md#context-bundle).
Operationally:

- A new run records `document_grounding: none` when no uploaded source is ready;
  later uploads rebuild it as `uploaded_evidence`. `available_context` reports
  city, project, GHGI, CCRA, HIAP, and uploaded-document presence independently.
  `city_population` reports the `{population, year}` the bundle's city profile
  gives the models, or `null`, so the Context tab shows what the run can cite.
  A rebuild whose population-only lookup fails keeps the previous figure.
  PDFs remain page-cited and native Markdown remains anchor-cited. Optional
  GHGI/HIAP failures do not block readiness, stale builds cannot win, and chat
  keeps the last completed bundle during rebuilds. Unchanged source analyses are
  reused only while their upload digest and analysis-contract version match, so
  an incremental rebuild analyzes only new or changed documents. The reconciler
  marks builds older than one hour retryable.
- `POST /v1/concept-notes/{run_id}/context-bundle/retry` and its CityCatalyst
  proxy rerun bundle assembly without rerunning OCR.
- Reader requests constrain the structured-output sections array to the exact
  supplied count; backend coverage checks remain authoritative.
- When a reader returns fewer or more sections than supplied, source analysis
  discards that response and rereads both halves, with at most two levels of
  splitting (seven calls per original partition) under the same concurrency limit.
  Every subgroup must pass coverage checks; incomplete results never enable chat.
- Source-analysis failures retain a content-free `error_reason` and numeric
  `error_details` alongside `error_code` in run progress and correlated service
  logs. These distinguish reader section-count mismatches from partitioning or
  tokenization text loss without exposing source text or provider payloads.
  The workspace derives chat and draft status from the same upload/context state;
  chat stays disabled until document context is ready, and failed analysis shows
  an error reference with a context retry action.
  An older failed upload does not block a newer successful upload or count toward
  required ready sources. Pending uploads and the latest failed upload still block.
- `POST /v1/messages` validates persisted CNB context before saving a user message
  or starting SSE. Pending uploads, a failed latest upload, an unfinished/failed
  bundle, or missing/mismatched ready-source IDs/digests return HTTP `409` with
  `detail.code: concept_note_context_not_ready`. The workspace supplies its run ID
  explicitly, and the service verifies that the run is bound to the supplied
  thread. Before SSE starts, the CC proxy preserves non-success HTTP statuses and
  exposes `{code, message}` for the readiness rejection so the workspace can show
  a specific recovery hint without retaining an unsent message in chat history.
  Ready city-only runs remain supported; ordinary non-CNB chat is unaffected.
- Eligible Concept Note chat turns receive compact summaries and the read-only,
  single-document `concept_note.sources.query` capability, plus complete verified
  source text when it fits the configured window. Apart from this budgeted
  `source_text`, raw source content, storage keys, credentials, and derived chunks
  are not persisted in the bundle.
- Chapter drafting reserves H1 for the final document title and generates each
  template chapter at H2. A separate reconciler marks drafting leases left
  `running` for more than one hour as retryable.
- When a newly uploaded source finishes analysis, a background re-check
  updates the chapters it affects. The re-check is a durable job stored in the
  run's `context_summary.source_revalidation` and queued in the same transaction
  that commits the bundle. One worker leases it at a time; a failed pass stays
  pending and the context-bundle reconciler retries it (up to three attempts,
  re-fetching source text with a service-minted token for the run owner), and
  leases left `running` for more than one hour return to pending. A later
  source re-queues an exhausted job. A review-only call
  (`prompts.cnb_source_impact_review`) receives the new source summary and every
  drafted chapter with its status and open gap questions, and returns only the
  chapter numbers to redraft. Each open gap in those chapters is then asked of
  the verified new source text with the focused source reader, capped by
  `prompt_budget.cnb_source_impact.max_gap_queries`; cited answers reach the
  drafter as `new_source_evidence`, together with the chapter's
  `current_body_markdown`, which it edits in place so accepted user edits and
  unaffected prose are kept; a contradicted existing fact is flagged with a new
  marker instead of being overwritten. Each redraft appends a revision, resolves
  only gaps with a cited answer as `evidence_update` by `system`, keeps deferred
  caveats, and reopens resolved gaps it contradicts. A gap the redraft drops
  without an answer is added back as a marker at the end of the chapter and
  stays open; a redraft that mismatches its markers is rejected and logged.
  The last
  confirmed revision is preserved, so an affected Ready chapter returns to
  review. The drafter also receives the chapter's `resolved_information` and
  `existing_open_gaps` so earlier answers stay applied and gap keys stay
  stable.

### Concept Note draft review and chat editing

`GET` and `POST /v1/concept-notes/{run_id}/draft` expose persisted chapters,
structured gaps and revision confirmation state. Missing-information markers
remain visible in the draft; users supply facts through chat and explicitly
accept the resulting edit proposals. Acceptance resolves matching gaps in the
same transaction, without a separate interview or background regeneration.
`POST /v1/concept-notes/{run_id}/chapters/{chapter_id}/confirm` confirms an exact
revision; open critical gaps and any remaining missing-information markers block
confirmation. Generated markers must match the structured gap questions before
the chapter is saved; mismatches fail generation rather than producing a chapter
that can be incorrectly marked Ready. A marker matches its gap when both have the
same `information_marker_key` (lowercased letter and digit runs, so Markdown
emphasis, quotes, punctuation, spacing and line breaks do not matter); the web
app mirrors this key and the marker pattern in `draft-markdown.ts`, so every
recorded gap opens from its marker.

Chat creates durable edit proposals; only explicit web review applies changes.
The LLM planner selects contextual matches or an explicit all-match replacement;
Python owns occurrence IDs, revision-bound offsets, and the minimal displayed
diff. Ambiguous selections and structural failures return to the agent for
correction before independent LLM review of meaning and factual support.
Factual evidence may be an uploaded source, a user quote, or a run context
section cited in `context_refs` (CityCatalyst `city`, `project`, `ghgi`,
`ccra`, `hiap`, or `manual_population`); cited sections are fingerprinted and a
later change marks the proposal stale on acceptance. Python
verifies exact anchors, source identities, cited context sections, user quotes,
required headings, and gap markers; it does not compare numeric tokens, override semantic judgments,
or add replacements after review. All-match operations exclude locked chapters,
template headings, and protected information markers and persist visible counts
with the proposal. Filling a complete, matching information gap still uses the
existing provenance and gap-resolution rules.
Review supports inline decisions and Accept all / Reject all, with source links
and refinement. Clarification questions, processing, failed, and stale responses
remain visible in the review area, including after reload; users can refine or
dismiss the response. Public revision-history, undo and restore endpoints are not
exposed. Internal revision/application records remain for auditing and safe retries.
No new provider credentials are required. CNB migration `20260907_120000`
provisions the gap and edit storage.
Merge revision `20260909_120000` joins that migration with chapter validation
revision `20260828_120000`. Revision `20260917_120000` adds the proposal's
persisted exclusion notices. Run `alembic -c cnb-alembic.ini upgrade head` from
`service/` to apply both branches from either existing head or a fresh database.
The original migrations remain unchanged.

See [the CNB architecture](../docs/ConceptNoteBuilderArchitecture.md#implemented-chat-revision-boundary-cc-732)
for planner validation, review and persistence rules. Run gap lifecycle tests with
`uv run pytest service/tests/cnb/test_workspace_gap_lifecycle.py -q`.

### Concept Note run foundation

`POST /v1/concept-notes/start` validates a CC-issued bearer token, verifies that
the supplied `user_id` is the token's canonical user, and rechecks access to
the selected city. It then creates a durable `concept_note_runs` row and its
empty `concept_note_context_bundles` row in one transaction. The run starts as
`active` at `assembling_context` and queues its initial thin bundle. Completion
advances it to `interviewing`; a later upload rebuilds the same run without
replacing its chat thread.

Creation is idempotent per `(user_id, idempotency_key)`. Replaying the same
normalized request returns the original run with HTTP `200` and
`created: false`; using that key with different input returns HTTP `409`.

`GET /v1/concept-notes?user_id=...&city_id=...` validates the same token identity
and city access, then returns only that user's runs for the selected city.
Successful CityCatalyst identity and city responses are reused within the
Climate Advisor process for at most 30 seconds, never beyond the bearer token's
JWT expiry. The cache uses only a one-way token fingerprint, coalesces
concurrent checks, and does not retain failed or denied responses.
Runs are ordered by `updated_at`, `created_at`, and `run_id`, all descending, so
the result is stable and most-recently-updated first. Upload registration and
failed, retry, or ready lifecycle transitions refresh the parent run's
`updated_at`. Each item includes the durable `run_id`, optional chat `thread_id`,
stored scope identifiers, lifecycle fields, timestamps, and `progress_summary`
copied from the persisted `context_summary`.

`GET /v1/concept-notes/{run_id}?user_id=...` returns only an owned run and
requires current city access before responding, using the same short-lived
successful-authorization cache. It exposes the same persisted status, workflow
step, and progress summary as the list contract. `PATCH` on the same route
accepts a trimmed 1-120 character `name` and updates both the run and its
dedicated thread title.

`PATCH /v1/concept-notes/{run_id}/population?user_id=...` accepts
`manual_population: {population, year}` or `null` to clear it. The value is
stored in the run's `context_summary`, returned by the run detail API, and
provided to chat and chapter drafting as `user_entered` data. It stays separate
from the CityCatalyst population record and `cc_context`; the CityCatalyst
proxy is `PATCH /api/v1/concept-notes/{runId}/population?city_id=...`.
Updates return `409` while chapter drafting is running so every generated
chapter uses the same population snapshot.

`POST /v1/concept-notes/{run_id}/duplicate` requires `Idempotency-Key` and
creates a new run and empty chat. It copies current chapter content, context, and
ready upload metadata with new mutable IDs while reusing immutable Markdown
artifacts. Messages, revision history, and exports are not copied. `DELETE` on
the run route removes its workspace (including edit proposals and applications),
run data, and every attached chat. It also deletes unreferenced uploaded source files,
OCR results, and OCR jobs through the service-authenticated CityCatalyst endpoint
`DELETE /api/v1/internal/ca/concept-note-sources`. Source artifacts still referenced
by another note are retained until the last note is deleted. City/project files
remain outside this boundary. Cleanup failures leave the run available for retry;
active OCR jobs must finish before cleanup can proceed. A legacy thread referenced
by multiple notes cannot be deleted.

Each run can own several chats. `threads.concept_note_run_id` (Alembic
revision `20260925_130000`, cascading on run deletion) attaches a thread to its
run, and `concept_note_runs.thread_id` names the one active chat that message
turns are scoped to. `GET /v1/concept-notes/{run_id}/chat/threads` lists the
attached chats newest first with their message count, latest timestamp, and a
preview of the first typed user message. `POST` on the same path opens a fresh
chat and makes it active without deleting earlier ones, and
`POST /v1/concept-notes/{run_id}/chat/threads/{thread_id}/activate` switches
back to an earlier chat (404 unless the thread is attached to that run). The
draft, workspace, sources, and context are shared by every chat of a run.
Duplicate, delete, opening a chat, and switching chats return HTTP `409` while
context or drafting work is active.

Migration `20260925_130000` handles legacy chats referenced by multiple runs:
the oldest run (then run ID as a tie-breaker) retains the original chat, and
each other run receives a copy with new thread/message IDs. Message content,
roles, tool metadata, timestamps, and thread metadata are preserved. Each
chat's stored workflow context is rebound to its own run. Run/thread owner
mismatches abort the transaction and require ownership repair before retrying.
The migration locks runs, threads, and messages until commit; schedule it with
chat traffic stopped. Downgrade removes the ownership column but keeps the
separate chats and active pointers so history and subsequent replies survive.
PostgreSQL regression coverage runs with `CNB_TEST_DATABASE_URL` configured:
`python -m pytest tests/test_thread_concept_note_run_migration.py` from `service/`.

Merge revision `20261005_120000` joins chat ownership (`20260925_130000`)
and structured uploads (`20261001_120000`) without changing either migration.
Merge revision `20261011_120000` joins that history with the custom application
template revision (`20261007_120000`), preserving both branches' schema and data
operations and keeping a single deployable head.
Run `uv run --directory service alembic upgrade head` from `climate-advisor/`
to apply both branches, including when either parent is already installed.

The Alembic revision `20260729_120000` provisions `concept_note_runs`,
`concept_note_context_bundles`, and `concept_note_uploads` in `CA_DATABASE_URL`.
When `thread_id` is supplied, the start operation also requires that durable
chat thread to belong to the authenticated user; it remains an integration
identifier rather than a run-table foreign key, while the thread row itself is
attached to the run through `threads.concept_note_run_id`. The authorized
`run_id` is also persisted as `concept_note_run_id` in thread context so later chat turns can
scope their prompt and source capability without trusting an LLM-provided run.
Binding either Concept Note or Stationary Energy context clears the competing
workflow identifier while preserving tokens and unrelated thread context.

CityCatalyst exposes authenticated proxy routes at
`POST /api/v1/concept-notes/start`,
`GET /api/v1/concept-notes?city_id=...`, and
`GET|PATCH|DELETE /api/v1/concept-notes/{runId}?city_id=...`, plus
`POST /api/v1/concept-notes/{runId}/duplicate?city_id=...`,
`GET|POST /api/v1/concept-notes/{runId}/chat/threads?city_id=...`, and
`POST /api/v1/concept-notes/{runId}/chat/threads/{threadId}/activate?city_id=...`. The proxy derives
`user_id` from the session, checks access to the requested city before issuing the
scoped CA token, forwards the duplicate idempotency key, and preserves Climate
Advisor response statuses. Climate Advisor remains authoritative for run ownership
and its stored city binding. The CityCatalyst dashboard consumes these routes; its
implementation details live in the repository architecture guide. The
CityCatalyst proxy reuses one successfully issued CA token per user until one
minute before its reported expiry and coalesces concurrent issuance. This
process-local token reuse gives Climate Advisor a stable credential to validate
through its 30-second successful-authorization cache.

### Concept Note city-context baseline

`POST /v1/concept-notes/{run_id}/cc-context` accepts a CityCatalyst `city_id`,
validates the CC-issued user token and immutable CNB run/city binding, then uses
the internal CityCatalyst GHGI inventory capabilities to select the newest
accessible inventory and build a compact context snapshot. The snapshot always
contains ordered GPC sectors I-V, sector-local completion and source-state
counts, and no more than five top sources. Both CityCatalyst capabilities and
the persisted CNB snapshot keep emissions in the CityCatalyst base unit using
explicit `kgco2e` fields; no kilogram-to-tonne conversion occurs. Request
`include_hiap: true` to include persisted high-impact actions for that same
inventory; otherwise the response omits the `hiap` key. `language` defaults to
`en`. Mitigation and adaptation stay separate. Each category returns every
explicitly city-selected action, or all persisted ranked actions when there is
no selection. The route never starts or repairs HIAP prioritization and applies
no hidden action cap.

The repository adapter reads and updates the migrated
`concept_note_runs` and `concept_note_context_bundles` tables. It replaces only
the GHGI and/or HIAP sections built by the current request, preserving the rest
of the bundle under the same database lock. Before reusing either cached
section, the route requires city access and the selected inventory. City access
may reuse the short-lived successful authorization described above.
GHGI status and emissions payloads must each contain GPC sectors I-V exactly
once. Incomplete or noncanonical CityCatalyst capability payloads return
`503 invalid_cc_context` without being persisted. A valid stored snapshot is
reused on later interactions after that access check. If the configured
database has not been migrated or is unavailable, the route returns
`503 cnb_storage_unavailable`.

## Database Schema

### Thread Table

Stores conversation threads linked to users. Simplified schema (indexes are
managed by Alembic):

```sql
CREATE TABLE threads (
  thread_id UUID PRIMARY KEY,
  user_id VARCHAR(255) NOT NULL,
  inventory_id VARCHAR(255),
  concept_note_run_id UUID REFERENCES concept_note_runs(run_id) ON DELETE CASCADE,
  reply_turn_id UUID,
  reply_turn_expires_at TIMESTAMP WITH TIME ZONE,
  context JSONB,
  title VARCHAR(255),
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  last_updated TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
```

Typical `context` fields include access-token metadata plus workflow-scoping
data such as a persisted `stationary_energy_draft_run_id`.

### Message Table

Stores all messages in conversations:

```sql
CREATE TABLE messages (
  message_id UUID PRIMARY KEY,
  thread_id UUID NOT NULL REFERENCES threads(thread_id) ON DELETE CASCADE,
  user_id VARCHAR(255) NOT NULL,
  text TEXT NOT NULL,
  role message_role NOT NULL, -- enum: user, assistant, system
  tools_used JSONB,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);
```

`tools_used` stores tool invocation metadata for audit and debugging. The LLM
history path may prune older tool payloads before a run, but the DB rows keep
the full saved metadata.

### Stationary Energy Draft Tables

Climate Advisor also persists CA-owned Stationary Energy draft workflow state:

- `stationary_energy_draft_runs`
  - One persisted draft workflow, optionally linked back to a chat thread
- `stationary_energy_draft_source_candidates`
  - Candidate datasources and normalized source rows captured for the draft
- `stationary_energy_draft_proposals`
  - Per-row proposed values plus recommended and alternate candidate references
- `stationary_energy_review_decisions`
  - Durable saved review decisions with versioning, commit status, and optional
    notation-key metadata
- `stationary_energy_staged_review_selections`
  - Active temporary chat-staged source or notation-key selections awaiting
    save, change, or rollback

`StreamingHandler` loads this state into chat context when the request is
scoped to an active `stationary_energy_draft_run_id`.

### DocumentEmbedding Table

Vector storage for RAG:

```sql
CREATE TABLE document_embeddings (
  embedding_id UUID PRIMARY KEY,
  model_name TEXT NOT NULL,
  embedding_vector VECTOR NOT NULL,
  filename VARCHAR(500) NOT NULL,
  file_path VARCHAR(1000),
  file_type VARCHAR(50) NOT NULL,
  chunk_content TEXT NOT NULL,
  chunk_index INT NOT NULL,
  chunk_size INT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL
);
```

## Vector Database Setup

### 1. Populate Vector Database

The knowledge-base PDFs are not in git. The upload calls OpenAI embeddings
(`OPENAI_API_KEY`) and appends rows; see [`vector_db/README.md`](vector_db/README.md)
for rerun and index caveats.

```bash
cd climate-advisor

# Add PDF files to `files/` directory
cp /path/to/documents/*.pdf vector_db/files/

# Process PDFs and upload embeddings
uv run python vector_db/upload_to_db.py --directory vector_db/files
```

### 2. Vector Search Configuration

Edit `vector_db/embedding_config.yml`:

```yaml
text_processing:
  max_token_limit: 8000

chunking:
  default_chunk_size: 2000
  default_chunk_overlap: 200

embedding_service:
  batch_size: 100
  requests_per_minute: 3000
```

### 3. Vector Index Planning

The migrated `embedding_vector` column is dimension-unconstrained (`VECTOR`),
and migrations do not create an approximate vector-similarity index. Search
works without one. Before adding an index, inspect the stored model/dimensions
and choose an index expression and operator class compatible with that data and
the installed pgvector version; do not assume the unconstrained column can use
a generic IVFFlat index unchanged.

## API Endpoints

### Health Check

```http
GET /health
```

**Response:**

```json
{
  "status": "ok"
}
```

`GET /health` reports process liveness without contacting PostgreSQL. Deployment
readiness probes use `GET /ready`, which returns `200` only after the database
configured by `CA_DATABASE_URL` accepts a query. Missing configuration or a
failed database query returns `503` without exposing connection details. Connection
acquisition and the query share a one-second deadline. Kubernetes liveness,
readiness, and startup probes explicitly allow three seconds in dev, test, and
production; MLflow and model availability are not liveness dependencies.

```http
GET /ready
```

```json
{
  "status": "ready"
}
```

### Create Thread

```http
POST /v1/threads
Authorization: Bearer <citycatalyst_user_token>
Content-Type: application/json

{
  "user_id": "user-123",
  "inventory_id": "inv-456",
  "context": { "data": "..." }
}
```

**Response (201):**

```json
{
  "thread_id": "550e8400-e29b-41d4-a716-446655440000",
  "inventory_id": "inv-456",
  "context": { "data": "...", "access_token": "<validated_request_bearer>" }
}
```

### Send Message And Stream Response

```http
POST /v1/messages
Authorization: Bearer <citycatalyst_user_token>
Content-Type: application/json

{
  "user_id": "user-123",
  "content": "What are climate risks?",
  "thread_id": "550e8400-e29b-41d4-a716-446655440000",
  "inventory_id": "inv-456",
  "options": { "model": "openai/gpt-5.6-terra" }
}
```

When calling `/v1/messages` directly, create the thread first via `/v1/threads`
or omit `thread_id` and let the service start a new conversation.

**Response (200, `text/event-stream`):**

```text
event: message
data: {"content": "Climate risks include..."}

event: tool_result
data: {"name": "climate_vector_search", "status": "executing", "arguments": {...}}

event: done
data: {}
```

Chat model calls retry early response-body read timeouts, read errors, and remote
protocol disconnects using the Agents SDK's per-model retry guard. The
`streaming` section in `llm_config.yaml` allows two retries with a jittered delay
of up to 500 ms by default. Setting `retry_attempts: 0` disables this recovery.
Pre-header connection/status failures keep the existing provider retry budget;
the stream policy does not retry their exhausted OpenAI exceptions again.

The runner stops retrying once the current model call emits non-replayable output,
including text, reasoning, or tool-call events. A later model call can recover
without rerunning already completed tools. Cancellation closes the provider stream
without retrying. Exhausted or unsafe-to-replay failures still send an error and
`done` with `ok: false`, `history_saved: false`; a partial reply is not saved as a
completed answer. HTTP 200 alone does not indicate successful completion.

`history_saved` covers the reply only: the user's question is stored before
streaming starts. When the Concept Note chat retries a failed turn it sends
`options.concept_note_turn: "retry"`, and `POST /v1/messages` skips storing the
question again if it is still the thread's latest message. A retry after a
request that never reached the service stores the question normally.

For Concept Note chat, Climate Advisor claims the thread when it stores the user
message and runs the accepted turn independently of the SSE connection. A browser
disconnect leaves the turn running so the assistant message and tool results can
be saved. A concurrent send or retry receives 409
(`concept_note_reply_in_progress`). Thread history returns `reply_in_progress`,
which the workspace polls while a reply is active.

A turn can run for up to 12 minutes. Its database lease lasts 60 seconds and
the worker renews it every 20 seconds, whether or not a browser is connected or
the model is sending text. If the worker stops unexpectedly, the lease expires
within a minute and a saved unanswered message can be retried. A worker that
cannot renew its lease (it expired or another turn owns the thread) stops
generating, and persistence refuses an assistant message from a turn that no
longer holds the lease. Apply CA Alembic revision `20261122_120000`
before rolling out the updated Climate Advisor workers.

Offline regression checks (from `climate-advisor/`):

```bash
uv run --directory service pytest tests/test_health.py tests/test_stream_resilience.py tests/test_mlflow_concurrency.py -q
```

## CityCatalyst Integration

### Token Management

1. **Authenticate each write**: Client supplies `Authorization: Bearer <token>`;
   Core validates the canonical subject against body `user_id`.
2. **Normalize stored credentials**: Body credential aliases are discarded; the
   validated request bearer is stored as `context.access_token`. A stored token
   cannot authorize a later write.
3. **Preflight renewal**: Internal Core tool calls share the authenticated turn
   context, renewing a token expired or within 10 minutes of expiry. A subsequent
   401/403 fails without replay.
4. **Renewed-token persistence**: Normal stream completion saves a renewed bearer;
   failed or cancelled turns do not persist that renewal.

### Inventory API Access

The default Clima inventory tool pack exposes:

- `inventory_list_accessible`
- `inventory_status_overview`
- `inventory_emissions_context`
- `get_all_datasources` as the temporary legacy datasource lookup

These tools:

- construct requests to CityCatalyst inventory capability endpoints
- automatically include the scoped JWT in the `Authorization` header
- refresh and persist the token when needed
- return compact, read-only inventory context to the agent, including
  organization/project breakdown fields from `inventory_list_accessible`
- require inventory name, type, and GWP disambiguation when city/year is not
  unique
- answer inventory/city count questions as "you have access to" summaries using
  totals plus `by_project`

### NativeInputCatalog Runtime Tools

Routing to these tools is prompt-driven: `prompts/tools/default_tool_policy.md`
and the `<routing>` section of `prompts/chat.md` tell the model to call
`native_input_discover` then `native_input_read` for ranked, prioritized, or
selected climate actions (HIAP and HIAP-MEED). Update both files and the tool
descriptions in `service/app/tools/native_input_catalog_tools.py` together when
a capability is added. The chat scope is the inventory the web client sends with
each message; Core fills the city from the authorized catalog row, so a chat
without an inventory cannot read inventory-bound capabilities.

#### Another city's inventory and multi-city questions

By default both catalog tools use the chat's inventory. They also accept an
optional `inventoryId` (UUID). The model takes it from
`inventory_list_accessible` for a named city or year, and it applies to that one
call only; Core re-authorizes it on every call, and a made-up UUID gives the
same "nothing found" result as an inventory the user cannot access. The prompt
limits a question to **at most 4 cities or city-years (`N_MAX = 4`)**, answered
in the order the user named them; the rest is requested in a new message. Four
sequential cities cost up to `1 + 2 x 4 + 1 = 10` model turns, so streamed chat
runs with `chat.max_agent_turns: 16` (`llm_config.yaml`, override with the
`CHAT_MAX_AGENT_TURNS` environment variable; integer from 1 to 64, anything else stops the service at startup). This limit applies to all streamed
chat, not only rankings. If a run still reaches it, the user gets a partial
answer instead of a generic error (`app/utils/max_turns_handler.py`). It keeps a
bounded summary (up to 5 actions per city, rank and name) of every successful
read, including reads of the chat's own inventory, and lists a city as "Not
finished" when its read has no summary the user can see.

Discovery failures are not "no ranking": a Core timeout, a server error or a
rate limit makes `native_input_discover` (and a failed `native_input_read`)
return `success: false` with `error_code: temporarily_unavailable`, and the
prompts tell the model to ask the user to try again. Authorization and
not-found answers still look like an empty catalog.

Access (CC-1060 PR 2): Core authorizes catalog rows at city and project, not by
creator. Organization admins, project admins of the row's project and
collaborators of its city read every ranking, selection and plan of that city
and project, for every year, including ones a colleague created. Users outside
the city and project still get "no ranking found", the same answer as for a
missing row. HIAP-MEED data is never readable through public inventories and
Clima never exports or offers it for download. See `docs/NativeInputCatalog.md`.

#### Real-LLM multi-city tests (local, opt-in)

`service/tests/real/` drives the real Climate Advisor app in-process against a
real local Core as a seeded user. It spends OpenRouter credit, so it is skipped
unless `RUN_REAL_LLM=1`. From the repository root:

The seed also holds the CC-1060 fixtures: city A8 (a 30-action HIAP ranking with
five selections, two implementation plans and a different 2022 ranking) and
city A9 (a 60-action HIAP-MEED ranking with output plans). Scenarios `P1`-`P16`
cover them for HIAP and HIAP-MEED.

1. `docker run --name cc1021-core-db -e POSTGRES_USER=citycatalyst -e POSTGRES_PASSWORD=development -e POSTGRES_DB=citycatalyst -p 5432:5432 -d postgres postgres -N 1000`
   (or `app/scripts/start-db.sh`), `docker compose up -d postgres` in
   `climate-advisor/`, then `npm run db:migrate` in `app/` and
   `uv run --directory service alembic upgrade head` here.
2. `npm run seed-cc1021-multicity` in `app/` (refuses non-local databases;
   `CC1021_DATASET=realistic` for the large-ranking set). It writes
   `service/tests/real/out/seed-fixture.json` (git-ignored; override with
   `CC1021_FIXTURE_PATH`).
3. `npm run dev` in `app/` with the `CA_SERVICE_INTEGRATION` feature flag on
   (see `app/env.example`). Core must be reachable at `CC_BASE_URL`.
4. `RUN_REAL_LLM=1 uv run --directory service pytest tests/real -k "R2 or R8" -s`
   with `OPENROUTER_API_KEY` and `CC_SERVICE_API_KEY` (or `CC_API_KEY`) set in
   the environment. `REAL_LLM_RUNS` (default 3) repeats each scenario and a
   scenario passes only if every run passes; `REAL_LLM_COST_CAP_USD` aborts the
   round when OpenRouter usage passes the cap.

The runner authenticates through Core's `user-token` endpoint with the service
key (no browser, no test shortcut in production code), records the payloads that
actually reach Core, and writes JSON/Markdown to `service/tests/real/out/`.
Hosted tracing (MLflow, LangSmith) is disabled for these runs. The runner never
writes to the vault.

When an authenticated CityCatalyst catalog context is available, Climate
Advisor registers two fixed tool definitions for the agent:
`native_input_discover` and `native_input_read`. Discovery calls Core on every
invocation, so a newly registered authorized entry can appear without
recreating the agent. When Core returns more than one authorized page, or when
a candidate-work budget stops the scan before the catalog is exhausted, the
discover tool exposes an opaque `continuationCursor` and accepts an optional
`cursor` argument; the cursor is request state only and is not an authorization
grant. An empty page with a cursor is valid and must be retried. Every selected read also goes back through Core, which independently
revalidates the caller scope, catalog lifecycle, capability membership, module
readiness, and bounded execution contract.

The catalog tools use the authenticated turn's shared bearer. If it is expired
or within the 10-minute safety margin, the server-owned request context renews
it before discovery/read. A 401/403 after preflight is returned through the
existing safe tool failure path without another refresh or replay. Legacy
internal inventory capabilities use the same canonical preflight context and
never derive a refresh identity from claimed `userId` / `user_id` request JSON.

Because write requests require a current validated bearer, an expired stored
thread token cannot register catalog or inventory tools. Each new turn still
needs a request `Authorization` bearer that passes Core identity validation;
mid-turn renewal uses only that turn's server-owned canonical subject, never a
stored or claimed `user_id`.

The v1 model-facing read arguments are limited to camelCase `catalogId`,
`capabilityId`, optional `language` and `inventoryId`, and a finite set of
capability-specific view arguments. Each capability accepts only its own
arguments; anything else is rejected before Core is called:

| Capability | Optional arguments |
| --- | --- |
| `hiap.inventory.context` (ranking and selections) | `language`, `scope` (`selected` or `ranked`), `type` (`mitigation` or `adaptation`), `limit` (1-50), `offset` |
| `hiap.action_plan.context` (one HIAP implementation plan) | none (the plan has its own language) |
| `hiap_meed.ranking.context` (mitigation only) | `language`, `limit` (1-50), `offset` |
| `hiap_meed.output_plan.context` | `language`, `chapters` (keys such as `legal_mandate_delivery`, `financing_precedents_pathway`, `city_fit`) |

Without `scope` the HIAP read keeps its original view (the city selection when
one exists, else the ranking). `scope: selected` returns every selected action
(there is no selection limit) and never falls back to the ranking;
`scope: ranked` lists the ranking in rank order with each action flagged
`selected`. Long lists are paged: results carry `counts.total`, `counts.offset`,
`counts.returned` and `truncated`, and the prompt tells the model to read again
with `offset` = `counts.offset` + `counts.returned` until `truncated` is false.
Discovery also passes a safe `displayName` (the action name of a HIAP plan, a
short label for a HIAP-MEED plan) so plans can be told apart. HIAP-MEED has no
adaptation ranking and no selections, and its legal, finance and city-fit
context exists only inside a generated output plan; the prompt states these gaps
and the pillar glossary (Impact, Alignment, Feasibility and their default
weights, from `hiap-meed/docs/pipeline-description.md`). Climate Advisor
does not accept an
arbitrary input object, storage path, credential, signed URL, or raw source
pointer. CNB producer registration and a bounded CNB capability remain outside
this integration.

Run the focused runtime catalog regression suite from `climate-advisor/`:

```bash
uv run --directory service pytest \
  tests/test_native_input_catalog_service.py \
  tests/test_native_input_catalog_tools.py \
  tests/test_agent_service.py \
  tests/test_streaming_handler.py \
  tests/test_citycatalyst_client_auth_contract.py -q
```

The environment-gated dynamic running-Core case additionally requires a
loopback `CC_BASE_URL`, an isolated empty local fixture scope, and explicit
`CA_AUTH_CONTRACT_ALLOW_CATALOG_MUTATION=1` opt-in. It refuses remote hosts or
pre-existing entries. It fails closed without withdrawal when registration
reports `created: false`; after a confirmed creation, it withdraws only the
returned ID or a single entry recovered by that execution's unique marker.

### Stationary Energy Draft Review Boundary

The Stationary Energy review tool pack uses the same scoped CityCatalyst token
for draft-save flows, but the ownership split is:

- Climate Advisor owns pre-commit draft state, staged review selections, and
  saved review decisions, including notation-key choices
- CityCatalyst owns the final user-facing inventory-write confirmation and
  commit flow
- The agent can list notation-key targets and stage `NO`, `NE`, `IE`, or `C`
  choices, but committed notation-key writes happen only after the reviewed
  draft is saved and the existing inventory-save confirmation is approved

## Testing

### Run All Tests

```bash
cd climate-advisor
uv run --directory service pytest tests/ -v
```

Pull requests run the CA test suite without requiring a live OpenRouter key.
Deployment builds additionally validate `OPENROUTER_API_KEY` before deploying.
The development workflow fails if any test in the full coverage run fails.

### Run Specific Test

```bash
uv run --directory service pytest tests/test_e2e_conversation.py -v
```

### Convention Checks

Agents also run the opt-in convention suites and the Ruff ratchet; see the root
[`AGENTS.md`](../AGENTS.md) for the base-comparison checks. The
`agent_conventions.py` files are excluded from ordinary pytest discovery.

```bash
# From climate-advisor/
uv run pytest --import-mode=importlib service/tests/agent_conventions.py benchmark/cnb/tests/agent_conventions.py
# From the repository root
python3 tools/ruff_ratchet.py climate-advisor --base origin/develop
```

### Prompt Flow Smoke Test

```bash
uv run --directory service python -m scripts.run_ca_e2e
```

### CNB Golden Set

Fixtures under `benchmark/cnb/fixtures/` evaluate the Concept Note
Builder pipeline stage by stage on three documents (two English, one Polish):

1. **extraction**: production source analysis plus per-chapter quotations for
   the fixture's template; every retained quotation and topic is judged against
   the complete original document.
2. **chapter_writing**: the production drafter and support check write every
   chapter from that run's extraction; facts transferred, claim support,
   chapter requirements, and `[Information needed: ...]` gaps (flagged,
   invented, or answerable) are judged.
3. **verification**: the production chapter validator runs on a frozen reference
   draft with seeded defects; findings are mapped to defects and false alarms.
4. **editing**: the production edit planner applies chat requests to the reference
   draft; outcomes, scope, fidelity, and post-edit consistency are judged.

Each stage runs once. Python checks the production output's exact quotations,
locators, marker/gap parity, seeded edits, and changed chapters. A configured
LLM judge evaluates meaning. Extraction is scored independently for every
chapter–fact pair: all mandatory pairs must pass, while desirable coverage is
reported separately. Code verifies extraction citations against retained text
owned by the receiving chapter. Human approval binds the answer key to its
source/template/requirement fingerprints; shipped fixtures remain pending.
Generated source summaries are excluded from all judge inputs.
Production generation is unchanged.

Run from `climate-advisor/`, with the service package on the import path:

```bash
export PYTHONPATH=service
uv run pytest benchmark/cnb/tests -q
uv run python -m benchmark.cnb.scripts.evaluate --label baseline
uv run python -m benchmark.cnb.scripts.evaluate \
  --fixture krakow-flood-drainage-plan --stage verification --stage editing
# Rebuild the viewer from saved runs (no model calls).
uv run python -m benchmark.cnb.scripts.publish
```

Reports record per-stage wall time, requests, tokens, and the cost OpenRouter
reports, by agent (`--parallel` runs the fixtures concurrently).
Every run is saved under `output/cnb_golden_set/runs/<run-id>/` and published to
the static viewer at `output/cnb_golden_set/index.html` (open it directly in a
browser). The viewer shows each run by stage and document, and **Compare runs**
diffs any two runs: configuration, stage results, and changed verdicts.
CNB-specific code, scripts, viewer, judge prompts, fixtures, tests, and committed
runs live in [`benchmark/cnb/`](benchmark/cnb/); reusable provider
usage accounting lives in `benchmark/utils/`. Pass
`--results-dir benchmark/cnb/results` to save a run with the committed ones. Only the
runs are committed; build that folder's viewer with
`PYTHONPATH=service uv run python -m benchmark.cnb.scripts.publish --results-dir benchmark/cnb/results`.

The live evaluation requires `OPENROUTER_API_KEY` for the production models and
`models.cnb_golden_set_judge` in `llm_config.yaml`. Review the four judge prompts in
[`benchmark/cnb/prompts/`](benchmark/cnb/prompts/). Reports record the configured
models and hashes of the loaded judge prompts. The separate non-required live CI
workflow runs only on manual dispatch to control provider usage. It supports frozen Markdown and fresh
production PDF conversion, partial reports, approved-baseline comparison and
downloadable viewer bundles. See [delivery setup and approvals](benchmark/cnb/DELIVERY.md)
for credentials, trusted baseline selection, retention and exit codes.

`PYTHONPATH=service uv run python -m benchmark.cnb.scripts.calibrate` evaluates the judge against separately
human-approved candidates, with labels hidden from requests. The 24 proposed
cases cover English/Polish, tables, units, dates and responsibilities; none are
yet human-approved. Reports separate agreement, serious false passes, pending
approval and unavailable judgments. See [calibration approval](benchmark/cnb/DELIVERY.md#approving-judge-calibration-labels).
Offline tests verify these contracts, not live judge accuracy.

See the [fixture README](benchmark/cnb/fixtures/README.md) for the stage
gates and how to add or change a fixture. The evaluator's module docstring
(`benchmark/cnb/scripts/evaluate.py`) documents its flags, outputs and exit codes.

## Docker Deployment (Local Testing)

This section is for local development and testing. It builds the Climate
Advisor image from your local working tree so your unpushed code changes are
included.

### Build Image (Local Source)

```bash
cd climate-advisor
docker build -f service/Dockerfile -t climate-advisor:dev .
```

### Run Container

```bash
docker run --rm \
  --env-file .env \
  --add-host host.docker.internal:host-gateway \
  -e CA_DATABASE_URL=postgresql://climateadvisor:climateadvisor@host.docker.internal:5433/climateadvisor \
  -e CNB_DATABASE_URL=postgresql://climateadvisor:climateadvisor@host.docker.internal:5433/cnb \
  -e CC_BASE_URL=http://host.docker.internal:3000 \
  -p 8081:8080 \
  climate-advisor:dev
```

### Docker Compose (With PostgreSQL)

Use the committed compose file at `climate-advisor/docker-compose.yml`:

```bash
cd climate-advisor

# Start both services
docker compose up -d --build

# View logs
docker compose logs -f climate-advisor

# Stop and remove containers
docker compose down
```

Notes:

- The compose setup uses `pgvector/pgvector:pg15` for PostgreSQL with vector
  support
- The app image and tag used for compose are local (`climate-advisor:dev`) and
  built from your local source
- The compose service is configured with `pull_policy: never` to avoid pulling
  remote images during local testing
- `.env.example` defaults `CA_DATABASE_URL` to `localhost:5433` to avoid
  conflict with CityCatalyst's local PostgreSQL on `5432`
- PostgreSQL is published on `localhost:5433` in compose to avoid conflicts
  with CityCatalyst's local PostgreSQL on `5432`
- Climate Advisor is published on `localhost:8081` so CityCatalyst can keep
  its local HIAP integration on `8080`
- Inside the compose network, Climate Advisor still connects to PostgreSQL on
  `postgres:5432`
- Because of this network difference, compose sets `CA_DATABASE_URL`
  explicitly in `docker-compose.yml`
- For local Docker testing against a host-running CityCatalyst app, compose
  overrides `CC_BASE_URL` to `http://host.docker.internal:3000`
- The compose service runs Alembic migrations automatically on startup before
  launching Uvicorn

## Kubernetes CNB Database Deployment

CNB database connections are configured in the environment-specific database
ConfigMaps under `k8s/`. The test ConfigMap sets `CNB_DATABASE_URL` to the
`cnb_test` database and user on
`dev-db-aurora.cluster-c5ipsfxjhb0m.us-east-1.rds.amazonaws.com`, port `5432`.
Both the test Deployment and CNB migration Job consume
`climate-advisor-db-configmap-test` through `envFrom`, following the existing
Kubernetes configuration pattern. The CA, development, and production database
configurations are unchanged.

After deployment, verify that the runtime connection uses database and user
`cnb_test`, the CNB migration Job completes, and required test funding/reference
data is present before running a full CNB smoke flow. This configuration change
does not copy development data or seed the new database.

Each deployment workflow launches the existing CA migration Job, then the CNB
Job (`alembic -c cnb-alembic.ini upgrade head`). The workflow waits for the CNB
Job to complete and stops before the application rollout if that migration
fails; a CA migration Job failure does not block the rollout. For production,
take an RDS snapshot or schema backup first; roll back the application image independently
and do not automatically downgrade a schema after application data has been
written.

## Observability

### MLflow Integration

Climate Advisor can log to the same deployed MLflow instance used by
HIAP-MEED. The split is experiment-based between services, and tag-based inside
Climate Advisor:

- `hiap-meed` remains the existing HIAP-MEED experiment
- `Clima` stores all Climate Advisor runs, including general `/v1/messages`
  chat, Stationary Energy draft, review, save, background generation, and
  draft-context chat runs, plus offline CNB funding-opportunity research

Each run includes tags such as `service`, `environment`, `workflow`,
`prompt_name`, `request_id`, `thread_id`, `inventory_id`, and the scoped
workflow run identifier when present. CNB chat interactions use the visible
`workflow=CNB` tag and retain the detailed route as
`workflow_name=concept_note_context_chat`. Full debug artifacts are logged with
bearer tokens, API keys, JWTs, and secrets redacted.
General chat, CNB chat/edits, and Stationary Energy share the same content-logging
contract: user messages, assistant responses, prompts, source context, and tool
inputs/outputs are recorded with credential redaction. CNB no longer suppresses
OpenAI autologging on its clients. `MLFLOW_ENABLED` controls MLflow for every flow;
the existing LangSmith/Agents SDK export policy remains separate and unchanged.

The shared helper creates runs through `MlflowClient` and keeps the client/run ID
in a task-local context. Tags, parameters, metrics, artifacts, and termination
always use that explicit ID, including across awaits. A failed or disabled run
scope cannot log to an enclosing request. Nested runs carry an explicit parent
tag; exceptions and cancellation mark only their own run failed. Queued writes
are drained on exit, and late child tasks cannot write to a closed request.
Async service flows use `async_start_run`, `async_workflow_trace`, and
`run_mlflow_io` to await blocking MLflow initialization, run creation, artifact
uploads, batch writes, and cleanup in worker threads. The request's run context
is set and reset in its original task. Cancellation waits for in-flight telemetry
before closing its run, including after repeated task cancellation, so pending
writes cannot race termination or leave a newly created run unclosed. Synchronous
research entrypoints continue to use `start_run` and `workflow_trace`.
`MLFLOW_ASYNC_LOGGING_ENABLED` alone does not offload artifact or run-lifecycle I/O.
The shared trace experiment is configured once at initialization; trace metadata
uses `mlflow.sourceRun`, `mlflow.trace.session`, and `mlflow.trace.user`, supported
by the locked MLflow runtime (currently 3.16.0).

CNB user interactions use stable, non-dynamic `mlflow.runName` values:

| Interaction | `mlflow.runName` |
| --- | --- |
| Start or idempotently replay a CNB run | `cnb_start` |
| Non-mutating CNB chat | `cnb_chat` |
| Resolve missing information (CC-730) | `cnb_missing_information` |
| Chat-driven document edit (CC-732) | `cnb_chat_edit` |

The durable CNB run ID is retained as `concept_note_run_id`; it is not appended
to the run name. Missing-information and chat-edit implementations must use the
reserved names above at their run-scoped mutation boundaries.

Every streamed `/v1/messages` turn uses the shared `conversation_trace` handler,
including CNB and Stationary Energy. Each `Climate Advisor Turn` root opens before
agent creation, stays open through persistence, and stores the user message and
assembled assistant response. `mlflow.trace.session` is the CA `thread_id`, so
Sessions groups all turns from the same conversation. Workflow tags and durable
`concept_note_run_id` / `stationary_energy_draft_run_id` retain the flow identity.
Standalone preparation and workflow jobs omit `mlflow.trace.session` so they
do not appear as extra chat turns. Find them in Traces using `thread_id` and
the workflow IDs; inline tool calls remain children of the actual chat turn.

`streamed`, `stream_status`, `response_chunk_count`, and `history_saved` describe
the outcome. These are visible trace attributes, not a custom animated MLflow UI
indicator. Cancelled requests retain partial assistant text and an error status;
unfinished model spans are closed with a reference to that partial root response.
Raw `mlflow.chunk.item.*` events are removed before export; other events, model
outputs, usage, and timing remain available.

Each distinct system/developer message is stored once per chat request
under the root's `Inputs > system_prompts`, keyed by SHA-256. Model-call inputs
contain explicit references to that snapshot and root span ID. MLflow does not
automatically inherit or expand a root prompt in a child's chat view: open the
root to read it. Changed prompts receive different snapshots. A subsequent user
message creates a new request/run, even in the same conversation session. Only
the logging copies change; provider requests retain their original full prompts.

All Clima chat function tools record redacted inputs and outputs in execution-level
`TOOL` spans with call IDs, timing, and exception status. Repeated same-name calls
are correlated by call ID. Empty tool artifacts are omitted, and JSON tool results
are logged in one representation without changing the runtime/persisted payload.
CNB edit planning, source analysis, chapter drafting/validation, funding research, and Stationary Energy
start/retry, generation, review and save also use the shared workflow trace helper.
Inline operations remain children of the chat turn. Background jobs start with
an independent async context and trace, correlated to the durable thread ID
(or workflow run ID when no thread exists), so they can finish after the chat.
Standalone workflow roots retain structured inputs/outputs and the same prompt
library and redaction. Workflow results are not presented as invented chat replies.

This compaction uses MLflow 3.2 or later (the lockfile currently resolves 3.16.0) and
uses its [span processing API](https://mlflow.org/docs/latest/api_reference/python_api/mlflow.tracing.html).
Event filtering currently uses an isolated OpenTelemetry event-buffer operation
covered by real SDK export/readback tests.
Run `python -m pytest tests/test_conversation_observability.py` from `service/`
for offline provider-stream, tool-execution, prompt-reference, and cancellation
coverage. These changes apply to newly emitted traces; historical traces are not
rewritten.

The shared MLflow variables match HIAP-MEED where deployment needs explicit
configuration (`MLFLOW_ENABLED`, `MLFLOW_TRACKING_URI`,
`MLFLOW_TRACKING_USERNAME`, `MLFLOW_TRACKING_PASSWORD`,
`MLFLOW_EXPERIMENT_NAME`, `MLFLOW_ENVIRONMENT`, the
`MLFLOW_HTTP_REQUEST_*` timeout/retry settings, `GIT_PYTHON_REFRESH`, and
`MLFLOW_ASYNC_LOGGING_ENABLED`). Agentic and general Climate Advisor flows are
separated by MLflow tags such as `workflow` and `context_mode`; active
Stationary Energy draft chat is tagged `prompt_name=stationary_energy_review`,
CNB chat is tagged `prompt_name=cnb_chat`, and general chat is tagged
`prompt_name=chat`. MLflow request previews for
active Stationary Energy turns show the composed shared core plus Stationary
Energy workflow prompt first, followed by the draft JSON context in
`<context>...</context>`. Other operational defaults such as the MLflow
`Created by` service identity are handled in code.

The offline CNB research CLI tags runs with
`module=concept_note_builder` and
`workflow=cnb_funding_opportunity_research`. It records the exact model,
reasoning effort, prompt SHA-256, turn usage, coverage counts, redacted review
artifacts, exact Markdown source snapshots, and the MLflow run ID embedded in
local `research_bundle.json`. Each run uses one parent workflow trace containing
the model and Firecrawl spans so tool latency and handled provider failures stay
visible with the model calls. The generic funding-opportunity CLI uses the
shared 15-turn model default when `max_turns` is omitted. The funded-project
similar-search wrapper applies its scoped 20-turn default before validation.

Pytest disables MLflow before test collection. Tests may exercise the logging
helpers with in-memory fakes, but they do not send runs or traces to the remote
`Clima` experiment.

GitHub Actions deployments can override the experiment name through the
repository variable `MLFLOW_EXPERIMENT_NAME`. It is a variable, not a secret,
because the value is a non-sensitive experiment name. The Kubernetes manifests
still keep the same default.

The authentication values are different: deployment workflows read
`MLFLOW_TRACKING_USERNAME` and `MLFLOW_TRACKING_PASSWORD` from GitHub Secrets,
then add them to the existing per-environment `kubectl set env` command
alongside the other service credentials. A manual deployment must set the same
environment variables after applying the manifests. Use the shared non-admin
service account; do not use the MLflow admin account or Flask signing secret.

Before enabling MLflow in an environment:

1. Confirm the MLflow UI is reachable at `https://mlflow-dev.openearth.dev`.
2. Confirm or create the experiment named `Clima`.
3. Set the MLflow environment variables documented above in `.env` or the
   Kubernetes deployment.
4. If the MLflow server later requires authentication, provide MLflow auth
   variables through Kubernetes secrets rather than configmaps.

Verify a local checkout without printing secrets:

```bash
uv run --directory service python -m scripts.mlflow_preflight
```

The command reports presence/absence for credentials, the configured tracking
URI, environment tag, and whether the `Clima` experiment resolves. It does not
print usernames, passwords, or create an MLflow run. Use a distinct
`MLFLOW_ENVIRONMENT` tag for local evidence, for example `local-david`.

Each agent tool call emits a sibling `TOOL` span under the request `CHAIN`
span, plus a redacted summary artifact at `chat/tool_invocations.json`. The
artifact is a request summary, not the orchestration proof. The per-tool
record includes `call_id`, `tool_name`, `sequence`, `state`, `outcome`,
`duration_ms`, `request_id`, `run_id`, argument key names, and output
metadata such as `success`, `error_code`, `action`, `entry_count`, and
`byte_size`. It never includes catalog/capability ID values, user or
inventory scope, bearer tokens, storage pointers, raw source content, full
tool arguments, full tool results, or the assistant response. If TOOL span
instrumentation fails, the summary artifact still uses that same redacted
projection instead of raw tool payloads. Fallback `state` / `outcome` follow
the tool result envelope (`success: false` is `failed` / `error`), not the
transport event status. An executing tool with no result stays `incomplete`.
A later uninstrumented call is merged into the summary instead of omitted.

In the MLflow UI, open experiment `Clima`, filter by `environment` and
`request_id`, open the request run, then inspect the trace waterfall for
`native_input_discover` before `native_input_read`.

The MLflow MCP client is an operator tool, not an application runtime
dependency. Do not add it to `pyproject.toml`. A local MCP session may use:

```bash
uv run --with 'mlflow[mcp]==3.12.0' mlflow mcp
```

Keep Climate Advisor pinned by the existing `pyproject.toml` and lockfile.

### LangSmith Integration

Enable tracing to monitor agent executions, tool usage, and performance:

1. **Get API Key**: https://smith.langchain.com/
2. **Set Environment Variable**:

   ```bash
   export LANGSMITH_API_KEY=your_api_key
   ```

3. **Enable In Config** (`llm_config.yaml`):

   ```yaml
   observability:
     langsmith:
       project: "climate_advisor"
       endpoint: "https://api.smith.langchain.com"
       tracing_enabled: true
   ```

### Request Logging

Each request includes a unique request ID (`X-Request-Id`) for tracing:

```text
2025-01-29 10:15:32 - app.routes.messages - INFO - POST /messages - user_id=user-123, thread_id=550e8400..., content_length=42
```

Stationary Energy context chat also uses workflow-specific trace metadata so it
can be separated from general conversation traffic.

## Troubleshooting

### `uv sync` TLS Or Certificate Errors On Windows

If `uv sync --locked --group dev` fails with `invalid peer certificate:
UnknownIssuer` and your shell is exporting `SSL_CERT_FILE` from Anaconda,
clear that variable for the current shell and retry:

```powershell
Remove-Item Env:SSL_CERT_FILE -ErrorAction SilentlyContinue
uv sync --locked --group dev --native-tls
```

### Database Connection Issues

If `docker compose up -d postgres` fails before creating the container, confirm
that Docker Desktop is running and `docker version` shows both client and
server sections.

```bash
# Test service/database readiness (requires the service running on port 8081)
curl --fail http://localhost:8081/ready

# Check migrations
uv run --directory service python -m alembic current

# Check the independent CNB migration chain
uv run --directory service alembic -c cnb-alembic.ini current
```

`CA_DATABASE_URL` and `CNB_DATABASE_URL` have separate Alembic version tables and
must be migrated independently. Do not run the default Climate Advisor Alembic
chain against the CNB database.

### Vector Search Not Working

```bash
# Verify pgvector extension
docker exec ca-postgres psql -U climateadvisor -d climateadvisor -c "\dx vector"

# Check embeddings table
docker exec ca-postgres psql -U climateadvisor -d climateadvisor -c "SELECT COUNT(*) FROM document_embeddings;"
```

### Token Refresh Failures

Enable debug logging:

```bash
export CA_LOG_LEVEL=debug
uv run --directory service uvicorn app.main:app --reload
```

Check token-handler logs for `CC_BASE_URL` and token-endpoint issues.

### LangSmith SSL Warnings During Local Tests

If the test suite passes but LangSmith emits post-run SSL warnings because the
local machine cannot validate `api.smith.langchain.com`, disable tracing for
the current shell while running tests:

```powershell
Remove-Item Env:LANGSMITH_API_KEY -ErrorAction SilentlyContinue
$env:LANGSMITH_TRACING = "false"
uv run --directory service pytest tests/ -v
```

## Contributing

1. Create a feature branch: `git checkout -b feature/my-feature`
2. Make changes and add tests
3. Run `cd climate-advisor && uv run --directory service pytest tests/ -v`
4. Submit a pull request

## License

See the repository [LICENSE](../LICENSE) for details.

## CNB reasoning summary streaming (CC-907)

CNB chat emits separate `progress` and `reasoning` SSE events. Progress includes
an explicit workflow stage and optional chapter title/completion counts. Reasoning
includes a model stream/item/part `id`, stage, optional chapter title, and text
`delta`; `replace: true` corrects a previously displayed summary.

CNB chat and source workers use OpenRouter's Responses API with detailed
summaries and `store: false`. Edit planner/reviewer calls use Chat Completions
with detailed summaries and `exclude: false`. Settings are centralized in
`app/utils/cnb_model_settings.py`; each role retains its configured effort.
Document workers outside a live chat retain non-streaming execution.

A bounded request-local queue delivers worker events before tools finish,
independently of transport heartbeats (CC-827). The adapter reconciles deltas and
completed snapshots without duplicates. Providers may omit readable summaries;
the app never generates substitutes. Encrypted content is excluded, and summary
text is not added to message history or reload responses. Provider calls follow
the shared Clima telemetry and credential-redaction contract described above;
the SSE adapter does not create separate summary artifacts.

The expandable Reasoning section opens during generation and shows current
workflow progress separately, with a progress bar when chapter counts are available.
Summaries use consistent muted italic typography and a subtle vertical divider;
Markdown headings and emphasis retain this styling instead of looking like final
answers. The section can be collapsed using its disclosure row. Before a summary arrives, it shows
a neutral thinking indicator. Summaries clear on completion, failure, or
cancellation. Interrupted streams without a terminal event restore controls
through the error path. Accepted CNB turns can still finish and save their reply
after disconnect; history polling recovers the answer, but reasoning summaries
are transient and worker restarts do not resume generation.

### Concept Note chat suggestions

CNB can optionally use `concept_note_ask_question` when a short set of concrete
choices makes a clarification or next-step decision easier for the user.
It ends the turn with a Markdown `message` and distinct `options`: 2–12 on
`reply` cards or 1–12 changes on `propose_edit` cards (no length cap, so an
option can be a complete rewrite when the user asks for alternatives to choose
from). The UI renders lettered answers and a custom-answer input
inside that assistant bubble. Informational answers, acknowledgements, and
open-ended questions can remain ordinary text; a previous choice does not force
another question or set of choices. Alternatives requested only for discussion,
with no decision to make yet, remain plain text. Exact requested counts up to 12
appear as individually selectable alternatives in one card. Larger requests
explicitly explain the card limit and use a complete plain-text list, or clearly
numbered batches with the remaining count and instructions to continue.
Conflicting point estimates remain separate unless source evidence supports a
range; an uncertainty caveat alone does not justify deriving one.
Each card has `on_answer`: `reply` (default; also assumed for cards saved
before the field existed) or `propose_edit`. Picking an option of the latest
`reply` card answers the question only: CNB does not register
`concept_note_edit_propose` for that turn, so it cannot start a document change.
A picked reply option with a `document_topic` ends the reply with one action that
prepares a proposed edit for review. CA supplies this action if the model omits
it. Informational and older unmarked cards continue as ordinary replies.
A custom answer, or a pick on a `propose_edit` card, keeps the normal edit path.
The planner and reviewer receive up to three recent saved cards (`question_cards`:
question, lettered options, the user's answer and the matching label).
`chosen_options` lists the option texts the user clicked; their exact words
count as user input for `user_input_quote`. Only a click is a pick: a typed
"go with option B" stays ordinary chat, which the planner resolves against the
cards, but the option's text is not user input. A confirmation pick carries
the original answer into `chosen_options`. A pick authorizes only what its card
asked about; it must not fill unrelated markers such as a project title or dates.
If the model sends invalid card arguments, the error goes back to the model,
which can correct them or answer in text; only a valid card ends the turn.
History returns the choices as `choices` and the mode as `choice_action`.
Clicking an option immediately sends its full text. The arrow or Enter sends
a custom answer. Both carry `context.concept_note_question_message_id`: use
`message_id` from history or `done.assistant_message_id` when `history_saved`
is true. CNB checks the question and appends its reply atomically. A superseded
question returns 409 (`concept_note_question_stale`) before the model runs.
Edit-scoped text that cannot form an `EditProposalRequest` (for example longer
than 8,000 characters) returns 422 (`concept_note_edit_request_invalid`) before
any thread or message is written.
Document edits require review. A failed turn can retry the exact saved answer
without duplicating its user message. The card claim is released when the turn
finishes and expires with the 60-second turn lease if the worker stops
unexpectedly; a retry then takes over and the old worker cannot save its reply. The
thread lease covers both ordinary CNB messages and answers submitted from cards.
Older clients that omit the card binding continue using ordinary chat. Older
threads with a context-only CNB binding are supported.
Older questions become read-only after a subsequent user message. Validated
choices reload from existing `tools_used` history via the `choices` response
field; raw tool audit data is not exposed.

The drafting-overview turn may offer contextual next-step choices when helpful;
it does not force the question tool.
No migration or extra model call is required for choices within a normal turn.
The standalone suggestions below are hidden while the latest message has choices.

`POST /v1/concept-notes/{run_id}/gap-question` authorizes the run, validates the
chapter/gap, and uses the suggestion model with `prompts/cnb/gap_question.md` to
return 1–4 questions for the gap's still-missing parts (answers accepted earlier
in the same chapter are skipped), each with zero or two to five answer categories
and a `where_to_find` hint (kind of document or office, never a citation). The
gap's source suggestions are sent as unverified values: each value gets its own
confirmation (`confirms: true`, no options), for which the UI shows its own
"still correct" choice and a field for the changed value, and no other question
asks for a confirmed value again. A reply with more than 4 questions is trimmed to
the first 4 instead of failing; the dropped parts stay open for the next round.
The model also receives the answers saved on this gap version (`earlier_answers`)
and asks only for what they miss. A narrowed gap returns its stored remaining
question without a model call.
It writes nothing; answers go through the review-only chapter-edit flow.
Generation failures return 503; browser disconnect cancels generation.

Gap answers:
- Binding: the form's edit request carries `gap_id`, `gap_version` and
  `answer_complete` in `concept_note_edit.scope`. Planning fails with
  `gap_changed` when that gap version is no longer open, and acceptance closes
  only that gap version plus any duplicate gap the same answer fully covers.
- Partial answers: answers that do not cover the whole gap are saved on the gap
  version with `POST /v1/concept-notes/{run_id}/gaps/{gap_id}/answers` (a
  `partial_answer` resolution, shown as `answered_so_far` to the UI, the
  gap-question model and the chat agent). A reviewed edit may narrow a marker to
  one new marker asking only for the remaining parts; the gap keeps its identity,
  moves to a new version and records its original question and accepted
  passages in `answer_progress` (CNB migration `20261121_120000`).
- Estimates: a hedged user value, or one derived from stated figures when the
  user asks, may fill a marker as a labelled estimate that names its basis
  (`estimate: true`). Accepting it leaves the gap in the `caveat` state, listed
  as an estimate to confirm without blocking export; a later bound answer that
  replaces the estimate resolves it. Values no one states are never estimated.

`POST /v1/concept-notes/{run_id}/chat/suggestions` proposes exactly two questions
for the authorized run and its active conversation. Questions target 3–7 words
and are limited to 80 characters each. The UI keeps them directly above the
chat input, outside the scrolling message history. The `cnb_chat_suggestions`
model uses `openai/gpt-5.6-luna` through the existing `OPENROUTER_API_KEY`, with
medium reasoning. Its prompt is `prompts/cnb/chat_suggestions.md`.

The model receives the first 20,000 `o200k_base` tokens of the created document
(in chapter order), up to six recent messages (2,000 tokens each), and compact
workspace metadata. Uploaded source bodies and internal identifiers are excluded.
The call has a 20-second deadline, no retries, and a 4,096-token completion cap.
Invalid output or provider failure returns an empty list so the UI uses two
translated deterministic questions. Suggestions never write messages or edit
the document; selecting one fills and focuses the composer. Suggestions refresh
after replies, tab changes, or run/draft revisions; the UI cancels stale requests.
The CityCatalyst proxy forwards that cancellation to Climate Advisor, which
cancels an in-flight model request when the client disconnects.

### Initial concept-note upload recovery

The creation request can include `initial_uploads` (up to 100 file identities: upload UUID, filename, SHA-256). These are saved in the run's existing JSON context before transfer. CC validates retried file bytes against this manifest and reuses the upload UUID and OCR/delivery job. After durable storage and queueing, CC records an idempotent receipt at `POST /v1/concept-notes/{run_id}/initial-uploads/{upload_id}/accepted` with the authenticated user and city scope.

The creation dialog automatically retries one transient network/server failure. Persistent failures leave an **Upload incomplete** workspace with optional retry/delete actions; no progress percentage is shown. Reopening retry asks for the original outstanding files and preserves already accepted files. Runs created without initial sources follow the existing workflow. Existing runs without a manifest are not retroactively classified. No database migration or new environment variable is required; deploy the CA contract before the frontend that sends manifests.

Regression coverage: `service/tests/test_concept_note_runs.py` verifies manifest and partial-receipt persistence across database sessions; `app/tests/concept-note-upload.jest.ts` checks identity replay and byte mismatch rejection; `app/e2e/concept-note-upload-recovery.spec.ts` exercises browser failure, reload, partial retry and lost-response recovery with controlled API responses.
