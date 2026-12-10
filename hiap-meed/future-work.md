# Only add information to this file that was clearly stated. Do not invent or assume future implementation work.

# Future work (HIAP-MEED)

This file tracks proposed enhancements and records which earlier items are
already implemented. Current-status notes describe the checkout, not deployment status.

## Legal constraints and soft requirements (Feasibility stage)

Source: Notion "How Legal Signals, Policy Signals, and Socioeconomic Indicators Work in HIAP Ranking"
`https://www.notion.so/openearth/How-Legal-Signals-Policy-Signals-and-Socioeconomic-Indicators-Work-in-HIAP-Ranking-319eb557728b80d4bf84edb7edd0449a?source=copy_link`

### 1) Non-blocking legal constraints -> feasibility evidence

- **Intent**: requirements that do not gate eligibility should appear as implementation notes.
- **Status**: proposed requirement-row and derived-note outputs are not implemented.
  - Current feasibility uses legal verdict scores and retains ownership/restriction descriptions, legal justification, and references as evidence. It does not process `strength="informational"` requirement rows.
- **Remaining**: derive UI-friendly implementation-note strings.
  - **Where**: `hiap-meed/app/modules/prioritizer/blocks/feasibility.py`
  - **Output**: feasibility evidence should include:
  - a structured list of constraint requirement rows (signal, operator, scope, evidence IDs)
  - a derived human-readable note list suitable for UI display ("permit may apply", "public procurement required", etc.)
- **Proposed ownership**: derived non-blocking implementation notes belong in feasibility. The current Hard Filter gates eligibility on `verdict_category="blocked"` and retains legal assessment summaries; this proposal does not remove that legal gate.

## Preview orchestration and artifact ownership

- **Current**:
  - prioritization artifact writing lives in `hiap-meed/app/modules/prioritizer/orchestrator.py`
  - exclusion preview artifact writing lives directly in `hiap-meed/app/modules/prioritizer/api.py`
  - both APIs now write artifacts, but the ownership layer is different because prioritization has a dedicated orchestrator and preview does not
- **Future**:
  - add a small preview orchestrator if the preview flow grows further
  - move preview artifact writing and run-level diagnostics out of `api.py` into that orchestrator
  - keep the API route thin so both APIs follow the same structure: route -> orchestrator -> services
- **Why this may help**:
  - keeps request-level logging and artifact behavior consistent across both APIs
  - gives the preview flow a clearer home for future fetch/validation/LLM stages
  - avoids crowding `api.py` with orchestration concerns over time

## Post-ranking explanations (new v1 stage)

- **Current (v1)**: optional LLM explanations are generated after ranking from implemented in-memory evidence (impact/alignment/feasibility/hard-filter), canonically in English, with optional stateless translation into requested non-English languages.
- **Current evidence**: `hiap-meed/app/modules/prioritizer/services/explanations.py` builds alignment facts for policy support, sector priority, selected/matched co-benefits, and timeframe, plus impact and feasibility drivers. These are implemented inputs, not future signals.
- **Expectation**: explanations should explicitly avoid inventing reasoning for any future signals until their scoring/evidence pipelines exist.
- **Future work**: consider adding an in-memory, process-local translation cache keyed by canonical explanation text, source language, target language, translation model, and prompt version to reduce repeated translation token usage without introducing persistent state.

## Upstream data clients (implemented; earlier future-work item)

- **Current**: synchronous upstream clients are implemented for city attributes, action pathways, action policy scores, mitigation feasibility scores, and financial feasibility scores. Their `HIAP_MEED_*_DATA_SOURCE` selectors default to `api`; file-backed `mock` remains available explicitly.
- **Legal source**: `HIAP_MEED_LEGAL_DATA_SOURCE` defaults to `s3`, configured through `HIAP_MEED_LEGAL_S3_BUCKET` and `HIAP_MEED_LEGAL_S3_KEY`. The deprecated legal `api` mode raises `UpstreamApiError` with status 503 before making an HTTP request.
- **Where**: `hiap-meed/app/services/data_clients.py` delegates to `city_attributes_api.py`, `action_pathways_api.py`, `action_policy_scores_api.py`, `action_mitigation_feasibility_scores_api.py`, `action_financial_feasibility_scores_api.py`, and `action_legal_assessments_s3.py` in the same services directory.
- **Validation**: upstream payloads use public models in `app/modules/prioritizer/models.py` and internal records in `app/modules/prioritizer/internal_models.py`.
- The earlier proposal to implement these HTTP clients is complete in code. No deployment switch or live upstream availability is asserted here.
