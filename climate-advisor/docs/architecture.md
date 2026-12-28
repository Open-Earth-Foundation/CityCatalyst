# Climate Advisor Service Architecture

This document covers the cross-cutting behaviour of the Climate Advisor (CA)
service that no single module states: the request and authentication flow, the
Stationary Energy review boundary, database placement, the write-auth contract
with CityCatalyst Core, Concept Note source revalidation, the SSE event
vocabulary, CityCatalyst integration and tracing rules. Tool registration and
prompt selection live in `AgentService.create_agent()`
(`service/app/services/agent_service.py`); prompt paths and budgets live in
`llm_config.yaml`.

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
the proposal and remain visible after reload. Planning, repairs and semantic
review share one 300-second deadline, with at most 12 document-agent turns per
attempt (`generation.prompt_budget.cnb_edits` in `llm_config.yaml`). Only
explicit acceptance writes revisions, subject to the existing revision and
idempotency checks.
See the [CNB revision boundary](../../docs/ConceptNoteBuilderArchitecture.md#implemented-chat-revision-boundary-cc-732)
for validation, inline review and persistence details.

## Request Flow

`POST /v1/threads` validates the bearer the same way, then creates the thread
and returns JSON `201 Created` with a `Location` header; it does not stream.
`POST /v1/messages` follows the full sequence below.

```mermaid
sequenceDiagram
    participant Client
    participant API as Climate Advisor API
    participant Thread as ThreadResolver
    participant DB as PostgreSQL
    participant Stream as StreamingHandler
    participant Agent as AgentService
    participant CC as CityCatalyst API

    Client->>API: POST /v1/messages with Authorization Bearer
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

On the Stationary Energy page before a draft run exists, the agent can start a
run with `continue_request` set. Once the run is ready, the page re-sends the
request with `stationary_energy_resume_after_draft_start`. The messages route
does not store it again, and the handler re-adds it after the "starting the run"
reply so the review agent answers it with the new data.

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

CA owns conversation state and pre-commit draft state; CityCatalyst owns
committed product data, permissions and version history, and every commit goes
through CityCatalyst. The review tools operate on CA-owned persisted draft state:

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
a separate session factory configured by `CNB_DATABASE_URL`. The two databases
have separate migration chains; see the
[migrations README](../service/migrations/README.md).

## NativeInputCatalog Consumption Boundary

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
and canonical-subject-bound.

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

## Concept Note Source Revalidation

The context bundle itself (schema, persistence guards, source analysis and
reuse of the last completed bundle) is described in
[`ConceptNoteBuilderArchitecture.md`](../../docs/ConceptNoteBuilderArchitecture.md#context-bundle).

When a new source finishes analysis, a review-only LLM call selects the chapters
it affects, and each of their open gaps is asked of the verified source text.
Only those chapters are redrafted with the cited answers, editing the current
chapter text in place so accepted user edits survive. Each redraft appends a
revision and reconciles gaps with the new evidence without replacing the last
user-confirmed revision. Only gaps backed by a cited answer close; any other
gap a redraft drops is added back as a marker at the end of the chapter and
stays open, and a redraft that mismatches its markers is rejected. The re-check
is a durable job in `context_summary.source_revalidation`, queued with the bundle
commit and retried by the context-bundle reconciler after failures or restarts.
It needs no template: a note with nothing drafted finishes without a model
call, and a note without a template is redrafted from its chapters' own titles
and descriptions.

## SSE Contract

Climate Advisor streams these SSE event types:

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

## CityCatalyst Integration

- Request-scoped canonical preflight renewal uses `RequestTokenRefreshContext`
  and `CityCatalystClient`; `TokenHandler` persists a renewed bearer after a
  successful streaming turn.
- Inventory tools call CityCatalyst APIs with the scoped bearer token.
- Successful bearer-token identity and city reads use a bounded, process-local
  30-second cache in `CityCatalystClient`. Keys contain a one-way token
  fingerprint; concurrent checks share one request, token expiry shortens the
  TTL, and failures are never retained.
- The CityCatalyst Concept Note proxy also reuses one successfully issued CA
  token per user while more than 10 minutes remain before expiry. Concurrent
  issuance is coalesced so polling routes present the same valid token to the
  CA cache.
- Stationary Energy draft-save uses the existing CityCatalyst draft-save route
  after CA has assembled a complete reviewed draft state.
- Inventory commit is not executed directly by CA chat tools; CA returns a
  confirmation payload and CityCatalyst owns the final inventory-write step.
- Stationary Energy notation-key commits use an internal CC capability only
  from the confirmed save-to-inventory path. Public notation-key routes remain
  backward compatible.

## Observability

All Climate Advisor chat modes share one handler and keep one `Climate Advisor Turn` root
span open through response persistence. Each root represents one user turn; MLflow's
Sessions view groups turns by the shared thread/session ID. Function calls are
recorded as child `TOOL` spans with call IDs and credential-redacted
inputs/outputs. Workflow operations (CNB source analysis, drafting and
validation; Stationary Energy generation, review and save) that run inline stay
under the chat turn; background tasks own independent traces linked by thread
and workflow IDs.
Standalone jobs omit `mlflow.trace.session`, so only conversation turns appear in
the Sessions view. Find workflow traces by their `thread_id` metadata.
