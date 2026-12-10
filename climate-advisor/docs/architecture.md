# Climate Advisor Service Architecture

## Overview

Climate Advisor is the FastAPI service behind CityCatalyst chat. The same
`/v1/messages` endpoint supports three runtime modes:

- General climate and inventory chat.
- Stationary Energy draft review chat scoped to a persisted
  `stationary_energy_draft_run_id`.
- Concept Note context chat scoped to an authorized `concept_note_run_id`.

All modes share thread persistence, token handling, SSE streaming, and the
Agents SDK runtime. Workflow-specific context and tools are resolved before the
shared streaming handler starts. Accepted Concept Note turns run independently
of the SSE subscriber under a renewable database lease and a deadline. A client
disconnect does not cancel generation; history polling can recover the persisted
reply. Worker restarts do not resume generation.

Concept Note chat exposes a proposal-only edit tool backed by a planner,
service, repository and authorized API. Explicit web review applies edits;
internal application records preserve safe retries and the audit trail.
The planner searches a fixed draft snapshot, reads chapter context on demand,
and proposes replacements using server-issued match IDs or an explicit
all-match selection. Tools compute anchors and return validation errors to the
agent for correction. Independent semantic review checks affected chapters
before a durable proposal is created; planner and reviewers share every source
quotation and a snapshot-pinned `query_source` lookup, and a final rejection
keeps its reviewer explanations for chat. Protected-match exclusions are counted in
the proposal and remain visible after reload. Only acceptance writes revisions,
subject to the existing revision and idempotency checks.
See the [CNB revision boundary](../../docs/ConceptNoteBuilderArchitecture.md#implemented-chat-revision-boundary-cc-732)
for validation, inline review and persistence details.

## Current Architecture (As-Implemented)

### System Architecture

```mermaid
flowchart TB
    subgraph Client["CityCatalyst Web App"]
        UI["Next.js / React"]
    end

    subgraph Service["Climate Advisor Service"]
        API["FastAPI<br/>/v1/threads<br/>/v1/messages"]
        Stream["StreamingHandler"]
        Agent["AgentService<br/>Agents SDK"]
        Review["StationaryEnergyAgentReviewService"]
    end

    DB[("PostgreSQL<br/>threads, messages,<br/>workflow state")]
    LLM["Chat provider<br/>OpenRouter or OpenAI"]
    CC["CityCatalyst APIs<br/>token, inventory, draft save"]

    UI --> API
    API --> Stream
    Stream --> Agent
    Stream --> DB
    Agent --> LLM
    Agent --> CC
    Agent --> DB
    Review --> DB
    Review --> CC
```

### Request Flow

```mermaid
sequenceDiagram
    participant Client
    participant API as Climate Advisor API
    participant Thread as ThreadResolver
    participant DB as PostgreSQL
    participant Stream as StreamingHandler
    participant Agent as AgentService
    participant CC as CityCatalyst API

    Client->>API: POST /v1/threads or /v1/messages with Authorization Bearer
    API->>CC: Validate bearer at /api/v1/internal/ca/auth/identity
    alt missing, malformed, rejected, or subject mismatch
        API-->>Client: HTTP 401 (no write)
    else Core identity unavailable
        API-->>Client: HTTP 503 (no write)
    else canonical subject matches body user_id
        API->>Thread: Resolve existing thread or create one
        Thread-->>API: thread
        API->>Stream: Start streamed response with canonical user and validated bearer
    end
    opt Stationary Energy draft run is present
        Stream->>DB: Load persisted draft snapshot and staged review state
        Stream-->>Stream: Build STATIONARY_ENERGY_DRAFT_CONTEXT_JSON + ui_context
    end
    opt Concept Note run is present
        Stream->>DB: Load compact ready bundle context
    end

    Stream->>Agent: Create scoped agent
    Agent->>LLM: Run prompt + tools
    Agent->>CC: Inventory capability or draft-save calls
    Agent->>DB: Read/write staged review data through tools
    Stream-->>Client: SSE message / tool_result / done
```

### Tool Registration Rules

`AgentService.create_agent()` builds the tool pack at request time:

- Added only for general chat (outside Stationary Energy page and Concept Note modes):
  - `climate_vector_search`
- Added for general chat when the request has CityCatalyst credentials and thread scope:
  - `inventory_list_accessible`
  - `inventory_status_overview`
  - `inventory_emissions_context`
  - `get_all_datasources` as the temporary legacy datasource lookup
  - The general prompt must disambiguate same-city/year inventories with
    inventory name, type, and GWP before calling inventory detail tools.
  - `inventory_list_accessible` includes organization/project metadata and a
    `by_project` breakdown so count answers use "access to" wording with
    totals explained by project.
- Added when the request is scoped to the Stationary Energy draft surface and
  no draft run is active:
  - `stationary_energy_start_draft`
- Added when the request is scoped to a Stationary Energy draft run:
  - `inventory_status_overview`
  - `inventory_emissions_context`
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

- Added with authenticated catalog context and a current Core credential in any mode:
  - `native_input_discover` and `native_input_read` (discovery is deferred to invocation).
- Added for authorized Concept Note context:
  - `concept_note_ask_question`.
  - `concept_note_help`, `concept_note_gaps`, and `concept_note_render_visual`
    when persisted agent context is available.
  - `concept_note_sources_query` when the context's workflow step permits source reads.
  - `concept_note_edit_propose` when source reads are permitted and the request
    supplies the server-prepared edit request.
  - General inventory, legacy datasource, and vector-search tools are excluded.

```mermaid
flowchart LR
    Pool["Climate Advisor tool pool"]
    Default["Default Clima"]
    Review["Stationary Energy review"]
    Core["Core inventory tools<br/>inventory_list_accessible<br/>inventory_status_overview<br/>inventory_emissions_context"]
    Legacy["Temporary legacy<br/>get_all_datasources"]
    StartDraft["Pre-draft tool<br/>stationary_energy_start_draft"]
    ReviewTools["Specialized review tools<br/>stage / confirm / save / rollback"]
    SharedContext["Shared no-argument context tools<br/>inventory_status_overview<br/>inventory_emissions_context"]

    Pool --> Default
    Pool --> Review
    Default --> Core
    Default --> Legacy
    Review --> StartDraft
    Review --> ReviewTools
    Review --> SharedContext
```

`AgentService.create_agent()` selects instructions from the active chat mode:

- General chat composes `prompts.core` with `prompts.chat`.
- Concept Note context chat composes `prompts.core` with `prompts.cnb_chat`.
- Stationary Energy draft-surface chat composes `prompts.core` with
  `prompts.stationary_energy_review` even before a draft run exists. In that
  state the handler sends a `STATIONARY_ENERGY_RUN_NOT_STARTED` context message
  instead of the draft snapshot, and the workflow tools are
  `stationary_energy_start_draft` plus the read-only, page-scoped
  `inventory_status_overview` and `inventory_emissions_context`.
- When the agent starts a run with `continue_request` set, the page re-sends the request
  with `stationary_energy_resume_after_draft_start` once the run is ready. The
  messages route does not store it again, and the handler re-adds it after the
  "starting the run" reply so the review agent answers it with the new data.
- Stationary Energy review chat composes `prompts.core` with
  `prompts.stationary_energy_review` and registers only tools scoped to the
  active draft review workflow. That pack includes read-only whole-inventory
  context tools plus Stationary Energy review tools, but not the pre-draft
  `stationary_energy_start_draft` tool.

## Stationary Energy Review Flow

```mermaid
flowchart LR
    Draft["Persisted draft run"] --> Context["StreamingHandler loads<br/>STATIONARY_ENERGY_DRAFT_CONTEXT_JSON"]
    UIContext["focused row / confirmed bulk /<br/>confirmed rollback from request"] --> Context
    Context --> Agent["Scoped Stationary Energy prompt + tools"]
    Agent --> Tools["Stationary Energy review tools"]
    Tools --> Staged["staged_review_selections"]
    Tools --> Decisions["review_decisions"]
    Tools --> Confirm["tool_result UI events"]
    Confirm --> Client["CityCatalyst review UI"]
```

The review tools operate on CA-owned persisted draft state:

- The draft snapshot contains `source_candidates`, `proposals`,
  `review_decisions`, and active `staged_review_selections`.
- Single-row and bulk actions stage temporary selections first.
- Notation-key actions first list CC-eligible Stationary Energy targets and the
  allowed settable keys (`NO`, `NE`, `IE`, `C`), then stage or roll back CA
  notation choices without writing inventory data.
- Save-to-draft persists complete `review_decisions`.
- Save-to-inventory remains a separate UI-confirmed CityCatalyst step after CA
  emits an inventory-save confirmation payload. That final save can commit
  both source/manual rows and saved notation-key rows.

## Persistence Model

Climate Advisor persists both normal chat history and Stationary Energy draft
workflow state in PostgreSQL. Concept Note runs, uploads, and context bundles
also use `CA_DATABASE_URL`. CNB workspace tables (chapters, revisions, gaps,
validations, edit proposals/applications and exports) and reference data use
a separate session factory configured by `CNB_DATABASE_URL`. The table below
summarizes the chat and Stationary Energy stores.

| Store                                        | Purpose                                                                                           |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `threads`                                    | Chat thread ownership, context, and refreshed tokens                                              |
| `messages`                                   | User and assistant chat history, including tool invocation metadata                               |
| `document_embeddings`                        | pgvector-backed climate knowledge retrieval                                                       |
| `stationary_energy_draft_runs`               | One persisted Stationary Energy draft workflow, optionally linked to a thread                     |
| `stationary_energy_draft_source_candidates`  | Candidate datasources and normalized source rows for the draft                                    |
| `stationary_energy_draft_proposals`          | Proposed Stationary Energy row changes with recommended and alternate candidates                  |
| `stationary_energy_review_decisions`         | Durable saved review decisions with versioning, commit status, and optional notation-key metadata |
| `stationary_energy_staged_review_selections` | Active temporary chat-staged source or notation-key choices awaiting save, change, or rollback    |

## Service And Utility Layers

### Route Layer

- `routes/threads.py`
  - Creates threads and stores initial context.
- `routes/messages.py`
  - Accepts chat requests and streams SSE responses.
  - Claims and renews Concept Note reply turns; `utils/cnb_detached_stream.py`
    keeps generation independent of the connected subscriber.

### Service Layer

- `services/agent_service.py`
  - Selects the model for the current workflow context.
  - Composes `prompts.core` with `prompts.chat` for general chat.
  - Composes `prompts.core` with `prompts.stationary_energy_review` for the
    Stationary Energy page, both before a run exists and during review.
  - Registers the pre-draft `stationary_energy_start_draft` tool only when the
    Stationary Energy surface is active and no draft run is loaded.
  - Keeps general inventory and vector-search tools out of active review chat.
  - Registers the correct tool pack for the request, including read-only
    whole-inventory context tools for both general inventory chat and active
    Stationary Energy draft review chat.
- `services/stationary_energy/stationary_energy_draft_repository.py`
  - Loads draft runs, proposals, decisions, and staged review selections.
  - Persists staged selection status transitions.
- `services/stationary_energy/stationary_energy_agent_review.py`
  - Orchestrates review staging, notation-key staging, preview, rollback, and
    draft-save flows.
  - Commits staged selection transitions through the repository and draft service.

### NativeInputCatalog Consumption Boundary

`services/native_input_catalog_service.py` provides the request-scoped
consumer seam for the NativeInputCatalog integration. It accepts the resolved
authenticated request context and defers Core discovery to the runtime tool
call. Core discovery is limited to its lightweight readiness result; it does
not load Climate Advisor capabilities or execute full reads for candidates.

`AgentService` registers the stable `native_input_discover` and
`native_input_read` tools only when authenticated catalog context and the
current Core credential are available. Registration makes no Core discovery
request and does not accept a client-selected catalog/capability pair.
Before persistence, `POST /v1/threads` and `POST /v1/messages`
validate the request `Authorization` bearer at Core's
`/api/v1/internal/ca/auth/identity` boundary. Missing, malformed, rejected, or
subject-mismatched credentials return the same HTTP 401 problem response.
Core identity unavailability returns HTTP 503. Neither case creates or mutates
a thread, message, or stored credential. After validation, routes use Core's
canonical user ID for ownership, readiness, persistence, streaming, and tool
registration. Thread context stores only that validated bearer as
`access_token`; conflicting body aliases and leftover persisted
`cc_access_token` values are discarded on the write.
`StreamingHandler` receives that canonical identity separately for catalog
context and ignores caller-supplied identity. Missing authentication fails the
write instead of disabling tools.

Write requests never refresh from a stored thread bearer or a claimed
`user_id`. After each write is authenticated, the request-scoped token context
may renew the current bearer before an authenticated Core tool call, using only
the canonical subject returned by Core for that request. It replaces the shared
token reference used by NativeInputCatalog, inventory, Stationary Energy, and
Concept Note tools. Capability payloads cannot choose the refresh subject. A
capability call is sent once after preflight renewal; a later 401/403 fails
closed and is not replayed. A renewed bearer is persisted under `access_token`
only after the streaming turn completes normally. Cancellation and failures do
not persist it, and the next turn still has to present a bearer accepted by Core.

This boundary is the write-auth contract for Climate Advisor chat: thread
creation, message writes, and the developer inventory check are authenticated
and canonical-subject-bound. Read-only thread-history GET remains unchanged.

At tool-call time, discovery returns only locally supported safe entries and
may include an opaque Core continuation cursor so later authorized pages remain
discoverable. Core bounds the number of raw active candidates examined per
request and emits that cursor even when the authorized page is short or empty.
A page or cursor is never cached as an authorization grant. A
read accepts a model-selected catalog/capability pair with finite bounded
arguments, then calls Core for fresh authorization and execution. Core remains
the final read-time authority; unavailable or invalid reads use the stable
non-disclosing response. Before discovery or read, the server-owned request
context renews a token that is expired or within the 10-minute safety margin.
The explicit `allow_token_refresh=False` contract remains for callers without
that authenticated context. A 401/403 after preflight fails through the safe
tool path without another refresh or replay. Refresh identity never comes from
request JSON.

- `services/stationary_energy/stationary_energy_review_resolver.py`
  - Resolves selectable sources, notation-key targets, pending review rows, and
    save-ready decision inputs for one persisted draft snapshot.
- `services/stationary_energy/stationary_energy_review_models.py`
  - Defines shared Stationary Energy review tool request and response payloads.
- `services/stationary_energy/stationary_energy_review_messages.py`
  - Builds language-neutral review message metadata for the UI.
- `services/stationary_energy/stationary_energy_chat_context.py`
  - Serializes persisted draft snapshots and request-shaped `ui_context` for
    Stationary Energy chat grounding.
- `services/stationary_energy/stationary_energy_tool_events.py`
  - Builds Stationary Energy `tool_result` SSE payloads for UI event cards.

### Tool Layer

- `tools/native_input_catalog_tools.py`
  - Exposes the stable `native_input_discover` and `native_input_read` tools
    for bounded Core-mediated catalog access.
  - Captures active request scope, filters discovery to locally supported
    capabilities, relays an optional opaque continuation cursor, rejects
    arbitrary runtime routing/scope or credential arguments, redacts forbidden
    result fields, and closes the short-lived Core client after each read
    invocation.
  - Validates the finite view arguments each capability accepts (`scope`,
    `type`, `limit`, `offset` for HIAP and HIAP-MEED rankings, `chapters` for a
    HIAP-MEED output plan) and passes a safe `displayName` from discovery
    labels so plans can be told apart.
- `tools/climate_vector_sync.py`
  - General climate knowledge retrieval.
- `tools/cc_inventory_wrappers.py`
  - The temporary legacy datasource wrapper used by the general prompt.
- `tools/inventory_context_tools.py`
  - The shared CityCatalyst inventory capability tools used by the general
    prompt and the scoped Stationary Energy review prompt.
  - Uses the authenticated turn's shared bearer and request-scoped canonical
    preflight renewal context.
- `tools/stationary_energy_review_tools.py`
  - The scoped Stationary Energy review tool pack backed by
    `StationaryEnergyAgentReviewService`.
- `tools/stationary_energy_start_draft_tools.py`
  - The scoped chat tool that starts Stationary Energy draft generation before
    a draft run is active and review proposals exist.

### Utility Layer

- `utils/streaming_handler.py`
  - Loads pruned conversation history.
  - Loads persisted Stationary Energy draft context and delegates Stationary
    Energy payload shaping to `services/stationary_energy/stationary_energy_chat_context.py`.
  - Enforces the Stationary Energy chat prompt budget.
  - Emits `tool_result` SSE payloads for normal tools and Stationary Energy UI
    events via `services/stationary_energy/stationary_energy_tool_events.py`.
  - Records request-local redacted MLflow `TOOL` spans for each agent tool
    call without changing SSE or persisted chat history. Summary artifacts use
    those records, or an equally redacted projection when span instrumentation
    fails, including Stationary Energy and other agentic workflows. Fallback
    records reuse the same envelope classifier as completed TOOL observations.
    Incomplete invocations stay non-success, and later uninstrumented calls are
    merged into the summary in call order.
- `utils/mlflow_logging.py`
  - Owns explicit run lifecycle, redaction, sibling per-tool observations,
    and the local configuration preflight used by
    `uv run --directory service python -m scripts.mlflow_preflight` from `climate-advisor/`.
- `utils/history_manager.py`
  - Prunes older tool metadata for LLM context while keeping full DB audit data.
- `utils/token_handler.py`
  - Persists the renewed request bearer after a successful streaming turn.

### Concept Note Source Context

The detailed bundle schema, persistence guards, source-analysis rules, and
capability contract live in
[`ConceptNoteBuilderArchitecture.md`](../../docs/ConceptNoteBuilderArchitecture.md#context-bundle).
Operationally, run creation schedules guarded background assembly. A run with
no uploaded source records `document_grounding: none`; a ready PDF or native
Markdown source rebuilds it as `uploaded_evidence`. Separate
`available_context` flags report CityCatalyst and uploaded-document presence,
and `city_population` reports the population the city profile gives the models.
Evidence keeps page or heading/block locators, optional GHGI/HIAP failures do
not block readiness, and eligible turns get one scoped read-only source query.
During rebuilds, callers keep using the last completed bundle; unchanged
document analyses are reused by digest and analysis-contract version. Reader
and chapter-drafter configuration remains in `llm_config.yaml`, and the public
CNB contracts live under `app/models/cnb`.

When a new source finishes analysis, a review-only LLM call selects the chapters
it affects, and each of their open gaps is asked of the verified source text.
Only those chapters are redrafted with the cited answers, editing the current
chapter text in place so accepted user edits survive. Each redraft appends a
revision and reconciles gaps with the new evidence without replacing the last
user-confirmed revision. Only gaps backed by a cited answer close; any other
gap a redraft drops is added back as a marker at the end of the chapter and
stays open, and a redraft that mismatches its markers is rejected. The
re-check is
a durable job in `context_summary.source_revalidation`, queued with the bundle
commit and retried by the context-bundle reconciler after failures or restarts.
It needs no template: a note with nothing drafted finishes without a model
call, and a note without a template is redrafted from its chapters' own titles
and descriptions.

## SSE Contract

Climate Advisor streams these SSE event types today:

- `message`
  - Token deltas and response text chunks.
- `tool_result`
  - Tool execution state and tool outputs.
  - Used for Stationary Energy confirmation and state-change payloads.
- `progress` and `reasoning`
  - Transient CNB workflow progress and provider-supplied reasoning summaries.
  - A bounded request-local queue forwards worker events before tools finish.
    Summaries are excluded from persisted message history and reload responses;
    providers may omit them.
- `warning`
  - Recoverable request issues, such as unavailable history.
- `info`
  - Non-error metadata such as token refresh notices.
- `error`
  - Streaming or token failures.
- `done`
  - Terminal response metadata for the request.

Stationary Energy review tool outputs may include one of these `ui_event`
values inside `tool_result` payloads:

- `stationary_energy_review_state_changed`
- `stationary_energy_review_bulk_confirmation_requested`
- `stationary_energy_review_change_confirmation_requested`
- `stationary_energy_review_rollback_confirmation_requested`
- `stationary_energy_inventory_save_confirmation_requested`
- `stationary_energy_draft_started`

## Prompts And Configuration

`llm_config.yaml` is the source of truth for model, prompt, retry, and history
settings.

- `prompts.core`
  - Shared Clima base prompt composed into general, Stationary Energy, and CNB chat.
- `prompts.chat`
  - Workflow prompt for general Climate Advisor chat.
- `prompts.stationary_energy_review`
  - Workflow prompt for the Stationary Energy page, before and during draft review.
- `prompts.cnb_chat`
  - Workflow prompt for authorized Concept Note context chat.

At runtime, Climate Advisor composes final instructions as:

- `prompts.core + prompts.chat` for general chat
- `prompts.core + prompts.stationary_energy_review` for active Stationary
  Energy page chat
- `prompts.core + prompts.cnb_chat` for Concept Note context chat

Workflow prompt `<tools>` sections include shared tool-policy fragments. Exact
tool argument contracts remain source-of-truth in the registered runtime tool
definitions rather than duplicated prompt text.
Each configured prompt file still defines the required prompt schema blocks on
its own; runtime composition wraps the selected workflow prompt inside
`<additional_instructions>`.

Prompt include directives such as `{{ include: tools/default_tool_policy.md }}`
are resolved relative to the including file first and then against the prompt
search roots discovered by `PromptsConfig`.

Stationary Energy chat also has a dedicated prompt budget:

- `StreamingHandler` prepends `STATIONARY_ENERGY_DRAFT_CONTEXT_JSON`.
- If needed, the draft snapshot is compacted before the run.
- The final runner input is trimmed to the configured `chat_context` budget.

## External Integrations

### LLM Providers

- OpenRouter is the default provider. General and Stationary Energy chat use
  Chat Completions; CNB chat uses Responses with detailed reasoning summaries
  and `store: false`. CNB source workers also use Responses, while edit planner
  and reviewer calls use Chat Completions with summary settings from
  `utils/cnb_model_settings.py`.
- Direct OpenAI chat endpoints are also supported through the same
  OpenAI-compatible client abstraction.
- OpenAI embeddings power `climate_vector_search`.

### CityCatalyst

- Request-scoped canonical preflight renewal uses `RequestTokenRefreshContext`
  and `CityCatalystClient`; `TokenHandler` persists a renewed bearer after a
  successful streaming turn.
- Inventory tools call CityCatalyst APIs with the scoped bearer token.
- Successful bearer-token identity and city reads use a bounded, process-local
  30-second cache in `CityCatalystClient`. Keys contain a one-way token
  fingerprint; concurrent checks share one request, token expiry shortens the
  TTL, and failures are never retained.
- The CityCatalyst Concept Note proxy also reuses one successfully issued CA
  token per user until one minute before expiry. Concurrent issuance is
  coalesced so polling routes present the same valid token to the CA cache.
- Stationary Energy draft-save uses the existing CityCatalyst draft-save route
  after CA has assembled a complete reviewed draft state.
- Inventory commit is not executed directly by CA chat tools; CA returns a
  confirmation payload and CityCatalyst owns the final inventory-write step.
- Stationary Energy notation-key commits use an internal CC capability only
  from the confirmed save-to-inventory path. Public notation-key routes remain
  backward compatible.

### PostgreSQL And pgvector

- SQLAlchemy async sessions back thread, message, and draft workflow
  persistence.
- pgvector stores semantic-search embeddings for the climate knowledge base.

## Conversation History And Prompt Budgets

Climate Advisor prunes older tool metadata for LLM context while preserving the
full audit trail in PostgreSQL.

For Stationary Energy review chat:

1. `load_conversation_history()` loads pruned history.
2. `StreamingHandler` loads the persisted draft snapshot.
3. `ui_context` from the request is attached to the snapshot when present.
4. The context message is compacted if it exceeds the configured prompt budget.
5. The final runner input is trimmed again before the streamed run starts.

## Observability

Each streamed request creates a `RunConfig` with workflow-specific metadata.
Stationary Energy context chat uses a dedicated workflow name and includes
`stationary_energy_draft_run_id` in trace metadata so it can be separated from
general conversations in traces and logs.

All Climate Advisor chat modes share one handler and keep one `Climate Advisor Turn` root
open through response persistence. Each root represents one user turn; MLflow's
Sessions view groups turns by the shared thread/session ID. The root stores the
user message, one hash-keyed copy of each system/developer prompt, the assembled assistant output,
and the final stream/persistence status. Child model spans reference the root
prompt snapshot and omit raw streaming-chunk events while retaining their final
outputs and diagnostic events. Function calls are recorded as child `TOOL` spans
with call IDs and credential-redacted inputs/outputs. CNB chat and edits now
record conversation and model/tool content under the same MLflow settings.
The existing catalog summary projection remains available in tool artifacts.
CNB source analysis/drafting/validation and Stationary Energy generation/review/save share
workflow tracing and prompt compaction. Inline operations stay under the chat;
background tasks own independent traces linked by thread and workflow IDs.
Standalone jobs omit `mlflow.trace.session`; only conversation turns appear in
the Sessions view. Workflow traces remain searchable by `thread_id` metadata.
