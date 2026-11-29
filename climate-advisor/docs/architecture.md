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
single shared stream starts.

Concept Note chat exposes a proposal-only edit tool backed by a planner,
service, repository and authorized API. Explicit web review applies edits;
internal application records preserve safe retries and the audit trail.
The planner searches a fixed draft snapshot, reads chapter context on demand,
and proposes replacements using server-issued match IDs or an explicit
all-match selection. Tools compute anchors and return validation errors to the
agent for correction. Independent semantic review checks affected chapters
before a durable proposal is created. Protected-match exclusions are counted in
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
    API->>CC: Validate bearer at /internal/ca/auth/identity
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

- Added outside active Stationary Energy review chat:
  - `climate_vector_search`
- Added when the request has CityCatalyst credentials and thread scope:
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
workflow state in PostgreSQL.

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
    `python -m scripts.mlflow_preflight`.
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

### Canonical document points

`services/document_workspace` owns semantic requirements independently of legacy
chapter gaps. Versioned template snapshots materialize points before drafting.
Explicit semantic keys share values across declared chapters; fallback keys are
template/chapter scoped. Candidates retain verified quotes and immutable source
identities and require human confirmation. Conflicting new evidence preserves an
accepted value while reopening the confirmation work. Structured extraction uses
the configured source reader and restores evidence positions in code. Each
partition is read against successive groups of form requirements. On supported
OpenAI models, the first group writes a reusable document prefix and later
groups can read it from the provider cache. Different partitions can be read
concurrently. A whole-document prompt is selected only for a single partition
whose full indexed payload fits every question group's budget. Multi-partition
and focused reads share the passage prompt. Local quote, attribution and type checks feed the reader's
support and citations directly to candidate grouping and narrative assembly.
Typed fields (number, date, choice) keep full evidence only. Narrative assembly uses
the `cnb_narrative_synthesizer` model. The reading reuse key covers its model and
prompt as well as the primary reader configuration. Assembly applies every
unambiguous placement or rejection in a layout and keeps a row the model repeated
inconsistently or omitted as separate evidence.
Candidate values use an explicit string/integer/number model schema, matching
the supported point types and the provider's strict structured-output contract.
The scoped Clima UI guide describes the same five tabs and distinguishes point
acceptance, prose review, working export and server-gated final export.

The isolated CNB database stores setup snapshots, points, candidates, immutable
point revisions, evidence needs, chapter dependencies, idempotent operations,
leased update jobs and exports. An accepted point revision and its update job
commit together. Generation occurs outside transactions; lease tokens, canonical
point vectors and chapter revisions fence the result. Free text gets a revision;
manual/Ready text gets an existing edit proposal. Proposal acceptance marks the
dependent versions current atomically with the accepted revision through
`persistence/concept_notes/point_reviews.py`; rejection and partial acceptance
settle failed freshness without accepting dependencies. The reconciler uses the
same proposal and exact point-vector checks for interrupted legacy work.
Failures retain the accepted
answer and expose retryable freshness separately.
Protected-update proposals retain generated gap definitions in private per-chapter
scope JSON. `persistence/concept_notes/proposal_gaps.py` reconciles only markers
present in each accepted chapter body inside the normal edit transaction. Removed
answered gaps close through the existing edit path; rejected or unselected changes
cannot create gaps, and absent resolved history is not reopened. This metadata is
excluded from public `EditScope` alongside source provenance.
Explicit setup Sync also calls `persistence/concept_notes/orphan_gaps.py` after
locking workspace state and chapters. It restores lost question metadata from
latest visible markers using conservative critical gaps and local recovery keys,
without changing text, accepted points or source provenance. Active normalized
questions deduplicate recovery; closed rows retain their original identity and
history. Ordinary reads do not perform this repair.
Before loading generation context, deferred jobs compare every active target
dependency against the current accepted vector under the workspace/job locks.
Jobs already incorporated by initial drafting complete without regenerating
later user edits or advancing an already-current workspace revision; missing or
outdated dependencies still require propagation. Draft fingerprints sort chapters
by position and identity so database row order cannot create a spurious revision.
Point vectors include the requirements of the target chapters. A different point
changing a shared target requeues the original chapter set, while unrelated
chapter work keeps its valid result or review proposal. Canonical gap keys use the
same bounded character contract as point keys and are retained without renaming.

Selection edits extend the same proposal JSON rather than adding another editor
store. `utils/cnb_selection.py` validates immutable codepoint anchors and computes
the bounded sentence window; tools, final plan validation and apply each enforce
it. The model receives only that chapter window plus inherited presentation
metadata. `utils/cnb_formatting.py` owns strict font/bold/italic span parsing,
deterministic formatting, and AI style-run guards. Server-owned window/formatting
metadata lives privately in proposal scope JSON; only the computed window is
projected read-only. Existing revision, provenance and human-decision controls
are shared by formatting and AI edits.

`persistence/concept_notes/source_provenance.py` owns the versioned source vector
stored inside each revision's existing `patch_summary`. Generation freezes source
identities before stripping IDs from model input and before awaiting the model.
The vector conservatively inherits every current/previous body supplied to that
call; edit planning additionally inherits confirmed bodies and prior proposals.
Proposal provenance stays in server-owned scope JSON and is excluded from the
public `EditScope`. Manual edits, proposal application, structure renames and
working-copy duplication retain base authority. Old assistant messages are excluded
from edit model inputs instead of being treated as fresh source evidence.

Export validates the union of exact latest-revision vectors and current accepted
point-candidate sources. Unknown legacy metadata cannot become a source-free
complete vector through editing or copying. It blocks final output with a new-note
recovery message; working export retains caveats. Final source-backed output also
requires a bound current-source validator, even for internal service callers.
Ready confirmation and final eligibility share a current-validation check against
the full template, canonical answer/policy and chapter fingerprint. A changed point
cannot reuse an older Ready validation merely because prose is unchanged.

`routes/document_workspace.py` obtains the existing canonical owner-authorized
run before each operation. Screen and scoped chat tools use the same point
service. Final export locks chapters before eligibility/rendering and persists
the exact revision identities; working exports retain caveats. A draft-content
fingerprint detects chapter/review changes between viewed and exported workspace
revisions. Empty/unrecognized template requirements cannot authorize final output.
The generic core prompt remains unchanged. Legacy resolved gaps are readable and
never automatically become accepted point values.
Accepted basis is projected as nullable `accepted_reason` from the immutable
accepted point revision, using the same helper for draft and validation inputs.
Mutable waiting-task notes remain workflow data and cannot rewrite that authority.

Chapter validation captures canonical point policy and current accepted state
on the server, including the immutable accepted reason for assumptions and
not-applicable answers. Completeness, consistency and answered-gap passes receive
only the model-safe values, labels and policy; point database identifiers and
versions remain in the internal freshness fingerprint. Rich chapter requirement
objects use their declared labels and keys, preserving optional/required policy.
Changing accepted values, reasons or point policy invalidates an earlier result
even when chapter prose has not yet changed. Accepted human facts need no
duplicate PDF citation; exceptions remain explicit and do not approve text or
clear persisted gaps automatically.

Validation also resolves the exact source vector captured by every current
chapter and accepted point supplied to consistency checks. An explicitly composed
CA session factory reads the owned run, ready uploads, selected-source digests and
full source-text bundle; the separate CNB factory reads immutable revisions and
point state. Identity, owner, filename, format and digest must match before private
identifiers are removed. All three passes receive the same complete source text
through the existing source-document renderer. Explicit source-free provenance
remains distinct from unknown, missing, mismatched or summary-only authority.
Unavailable authority fails actionably before model evaluation. Complete source
messages count against the existing prompt budget and are never truncated.

A versioned authority fingerprint covers only the captured source identities,
grounding status and exact model-visible text/metadata. Unrelated newly uploaded
sources cannot stale a review. Validation checks this contract before and after
model execution and again before persistence; snapshots, final eligibility and
confirmation use the same live authority check. Workspace projections batch one
CA snapshot across chapters. These checks are optimistic across the two stores;
the final CC source lifecycle validator still runs at export. Effective chapter
required policy is the template requirement or existing chapter policy, so models
never ask users to edit stale internal required flags.

Source authority acquires its owned CA connection before opening a CNB
transaction, then reuses that connection for the locked freshness check. Nested
draft-start and edit/structure workflow transactions explicitly lend their CA
session through a task-local scope; borrowing never commits, rolls back or
closes the caller's transaction. Column reads bypass borrowed ORM identity caches.
Read-only HTTP/tool authorization sessions are detached and released before these
operations begin. Validation template loading does not open unused CA navigation
reads or retain connections across model execution.

Candidate acceptance and export perform the existing remote CC lifecycle check
with local database connections released, because CC may call CA again to
authorize a reused upload. The subsequent locked operation rechecks the exact
verified candidate/source vector, point/revision versions and current authority;
a changed vector aborts rather than accepting a different source. This preserves
the optimistic lifecycle gate without a CA-pool/CNB-lock callback cycle. Real
PostgreSQL regression tests use distinct CA/CNB schemas with two CA connections
and no overflow, concurrent apply/confirm/polling, and reentrant source checks.

The CC adapter reuses IngestDocumentPool/NativeInputCatalog through target-run
associations. `document_workspace/source_access.py` binds the authenticated
caller to a Core source-availability check when accepting candidates or exporting.
Core verifies the original shared source lifecycle, visibility, scope and digest
before serving copied Markdown/structured artifacts; the lightweight availability
response returns the immutable Markdown digest. This prevents an old run copy
from retaining authority after the shared source is withdrawn or superseded.

For point-backed runs, the existing durable source-revalidation job extracts
candidates instead of silently incorporating unconfirmed values into prose.
Explicit setup sync also retries current ready, matching-digest sources when the
template is unchanged. `document_workspace/source_sync.py` queues this work after
the CNB setup commit and starts the existing retained worker. Replaying the setup
operation can repair a subsequent CA queue failure; completed reading checkpoints
and accepted facts are retained.
Explicit template selection also queues existing sources for the new requirements.
If selection occurs during source reading, requeued IDs survive completion of the
current pass, including when the same upload is requested again. Each worker claim
has a token so an expired worker cannot finish a replacement worker's lease.
For legacy runs without point setup, a review-only LLM call selects the chapters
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
  - Shared Clima base prompt used in every workflow.
- `prompts.chat`
  - Workflow prompt for general Climate Advisor chat.
- `prompts.stationary_energy_review`
  - Workflow prompt for active Stationary Energy draft review chat.

At runtime, Climate Advisor composes final instructions as:

- `prompts.core + prompts.chat` for general chat
- `prompts.core + prompts.stationary_energy_review` for active Stationary
  Energy draft review chat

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

- OpenRouter is the default chat-completions provider.
- Direct OpenAI chat endpoints are also supported through the same
  OpenAI-compatible client abstraction.
- OpenAI embeddings power `climate_vector_search`.

### CityCatalyst

- Token refresh flows through `TokenHandler`.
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
