// Types owned by the `plan` package, split out of src/util/types.ts (CC-1312).
// Other packages import them from "@/modules/plan".

import type { z } from "zod";
import type {
  conceptNoteCustomTemplateRequest,
  conceptNoteFunderCreateRequest,
} from "@/util/concept-note-funder";
import type { EditProposal } from "@/util/concept-note-edit-types";
import type {
  ACTION_TYPES,
  HighImpactActionRankingStatus,
} from "@/modules/shared";

export interface CoBenefits {
  air_quality: number;
  water_quality: number;
  habitat: number;
  cost_of_living: number;
  housing: number;
  mobility: number;
  stakeholder_engagement: number;
}

export interface GHGReductionPotential {
  stationary_energy: string | null;
  transportation: string | null;
  waste: string | null;
  ippu: string | null;
  afolu: string | null;
}

export interface AdaptationEffectivenessPerHazard {
  floods: string | null;
  storms: string | null;
  diseases: string | null;
  droughts: string | null;
  heatwaves: string | null;
  wildfires: string | null;
  landslides: string | null;
  "sea-level-rise": string | null;
}

export interface BaseAction {
  id: string;
  hiaRankingId: string;
  lang: string;
  type: ACTION_TYPES;
  name: string;
  hazards: string[];
  sectors: string[];
  subsectors: string[];
  primaryPurposes: string[];
  description: string;
  dependencies: string[];
  cobenefits: CoBenefits;
  adaptationEffectivenessPerHazard: AdaptationEffectivenessPerHazard;
  equityAndInclusionConsiderations: string | null;
  costInvestmentNeeded: string;
  timelineForImplementation: string;
  keyPerformanceIndicators: string[];
  powersAndMandates: string[];
  biome: string | null;
  isSelected: boolean;
  actionId: string;
  rank: number;
  explanation: { explanations?: Record<string, string> };
  created: Date;
  last_updated: Date;
}

export interface MitigationAction extends BaseAction {
  type: ACTION_TYPES.Mitigation;
  GHGReductionPotential: GHGReductionPotential;
  adaptationEffectiveness: null;
}

export interface AdaptationAction extends BaseAction {
  type: ACTION_TYPES.Adaptation;
  GHGReductionPotential: null;
  adaptationEffectiveness: string;
}

export type HIAction = MitigationAction | AdaptationAction;

export type HIAPResponse = {
  id: string;
  locode: string;
  inventoryId: string;
  lang: string;
  jobId: string;
  status: HighImpactActionRankingStatus;
  created: Date;
  last_updated: Date;
  rankedActions: HIAction[];
  unrankedActions?: HIAction[]; // Transformed actions from Global API
};

export interface RiskAssessment {
  hazard: string;
  keyimpact: string;
  risk_score: number;
  original_risk_score?: number;
  hazard_score: number;
  exposure_score: number;
  vulnerability_score: number;
  original_vulnerability_score?: number;
  risk_lower_limit?: number;
  risk_upper_limit?: number;
  normalised_risk_score?: number;
}

export interface Indicator {
  hazard: string;
  keyimpact: string;
  category: string;
  indicator_name?: string;
  value?: number;
}

export interface CCRATopRisksData {
  riskAssessment: RiskAssessment[];
  indicators?: Indicator[];
  cityName?: string;
  region?: string;
}

export interface RiskAssessmentAdaptaBrazil {
  timeframe: number;
  sector_id: number;
  sector_name: string;
  risk_id: number;
  risk_name: string;
  risk_component_id: number;
  risk_component_name: string;
  risk_value_numeric: number;
  risk_value_string: string;
  risk_component_value_numeric: number;
  risk_component_value_string: string;
  null_type: string;
  value_status: string;
  spatial_support_level: string;
}

export interface IndicatorAdaptaBrazil {
  timeframe: number;
  sector_id: number;
  sector_name: string;
  risk_id: number;
  risk_name: string;
  risk_component_id: number;
  risk_component_name: string;
  risk_value_numeric: number;
  risk_value_string: string;
  risk_component_value_numeric: number;
  risk_component_value_string: string;
  null_type: string;
  value_status: string;
  spatial_support_level: string;
  impact_chain_id_1: number;
  impact_chain_name_1: string;
  impact_chain_id_2: number;
  impact_chain_name_2: string;
  impact_chain_id_3: number;
  impact_chain_name_3: string;
  base_indicator_id: number;
  base_indicator_name: string;
  base_indicator_level: number;
  impact_chain_1_value_numeric: number;
  impact_chain_1_value_string: string;
  impact_chain_2_value_numeric: number;
  impact_chain_2_value_string: string;
  impact_chain_3_value_numeric: number;
  impact_chain_3_value_string: string;
  base_indicator_value_numeric: number;
  base_indicator_value_string: string;
}

export interface CCRATopRisksDataAdaptaBrazil {
  riskAssessment: RiskAssessmentAdaptaBrazil[];
  indicators?: IndicatorAdaptaBrazil[];
  cityName?: string;
  region?: string;
}

export interface ConceptNoteRun {
  run_id: string;
  thread_id: string | null;
  name: string;
  city_id: string;
  project_id: string | null;
  funder_id: string | null;
  selected_funding_opportunity_id: string | null;
  status: string;
  workflow_step: string;
  progress_summary: Record<string, unknown>;
  manual_population?: { population: number; year: number } | null;
  uploads?: Array<{
    upload_id: string;
    run_id: string;
    status: ConceptNoteUploadStatus;
    filename: string;
    source_label?: string | null;
    source_role?: ConceptNoteSourceRole;
    source_format: "pdf" | "markdown";
    page_count?: number | null;
    error_code?: string | null;
    received_at: string;
    completed_at?: string | null;
  }>;
  created_at: string;
  updated_at: string;
}

export interface ConceptNoteRunListResponse {
  runs: ConceptNoteRun[];
}

export interface ConceptNoteChatThread {
  thread_id: string;
  title: string | null;
  created_at: string;
  last_message_at: string | null;
  message_count: number;
  preview: string | null;
}

export interface ConceptNoteChatThreadListResponse {
  active_thread_id: string | null;
  threads: ConceptNoteChatThread[];
}

export interface ConceptNoteTemplateChapter {
  chapter_ref: string;
  title: string;
  description?: string | null;
  required?: boolean | null;
  required_fields?: string[] | null;
}

export interface ConceptNoteApplicationContext {
  run_id: string;
  city_id: string;
  funder: {
    id: string;
    name: string;
  } | null;
  opportunity: {
    id: string;
    name: string;
  } | null;
  template: {
    id: string;
    name: string;
    output_format: string | null;
    chapter_schema: ConceptNoteTemplateChapter[];
    required_fields: string[];
  } | null;
  /** Set only when the note uses its own template instead of a funder's. */
  template_source?: ConceptNoteFundingAddedFrom | null;
  included_sources: {
    city: boolean;
    project: boolean;
    ghgi: boolean;
    ccra: boolean;
    hiap: boolean;
  };
}

export interface ConceptNoteFundingOpportunity {
  id: string;
  name: string;
  applicant_type: string | null;
  category: string | null;
  sector: string | null;
  region_scope: string | null;
  finance_route: string | null;
  instrument_type: string | null;
  min_award: string | null;
  max_award: string | null;
  currency: string | null;
  status: string | null;
  summary: string | null;
  hazards: string[];
  interventions: string[];
  known_gaps: string[];
  /** Set for programmes a user added from a document or by hand. */
  added_from?: ConceptNoteFundingAddedFrom | null;
  template: ConceptNoteApplicationContext["template"];
}

export interface ConceptNoteFundingAddedFrom {
  kind: "document" | "manual";
  filename: string | null;
}

/** Reviewed funder, programme and template; see `conceptNoteFunderCreateRequest`. */
export type ConceptNoteFunderCreateRequest = z.infer<
  typeof conceptNoteFunderCreateRequest
>;
/** Reviewable `funders` columns. */
export type ConceptNoteFunderFields = ConceptNoteFunderCreateRequest["funder"];
/** Reviewable `funding_opportunities` columns. */
export type ConceptNoteProgrammeFields =
  ConceptNoteFunderCreateRequest["opportunity"];
/** Reviewable `funder_templates` columns; `required_fields` is derived. */
export type ConceptNoteTemplateFields =
  ConceptNoteFunderCreateRequest["template"];

/** A note's own template; see `conceptNoteCustomTemplateRequest`. */
export type ConceptNoteCustomTemplateRequest = z.infer<
  typeof conceptNoteCustomTemplateRequest
>;

/** Values extracted from a funder document, awaiting review. */
export interface ConceptNoteFunderImportDraft extends Omit<
  ConceptNoteFunderCreateRequest,
  "import_id"
> {
  /** Field paths the document did not state, e.g. `funder.region`. */
  missing: string[];
}

export interface ConceptNoteFunderImport {
  import_id: string;
  upload_id: string;
  filename: string;
  /** A funder import fills every section; a template import only `template`. */
  kind: "funder" | "template";
  status: "processing" | "ready" | "failed";
  /** While processing: whether the upload is still converting to text. */
  stage?: "converting" | "reading" | null;
  error_code: string | null;
  draft: ConceptNoteFunderImportDraft | null;
}

export interface ConceptNoteFunderImportResponse {
  funder_import: ConceptNoteFunderImport | null;
}

export interface ConceptNoteFunderCreateResponse {
  funder_id: string;
  funding_opportunity_id: string;
}

export interface ConceptNoteFunder {
  id: string;
  name: string;
  funder_type: string | null;
  country: string | null;
  region: string | null;
  profile: Record<string, unknown>;
  opportunities: ConceptNoteFundingOpportunity[];
}

export interface ConceptNoteFundingSelection {
  funder_id: string | null;
  selected_funding_opportunity_id: string | null;
  expected_funder_id: string | null;
  expected_funding_opportunity_id: string | null;
  /** The note's own template; replaces the funder and programme. */
  custom_template: ConceptNoteCustomTemplateRequest | null;
  expected_custom_template_id: string | null;
  acknowledge_draft_review: boolean;
}

export type ConceptNoteDraftRunStatus =
  "not_started" | "running" | "failed" | "complete";

export type ConceptNoteDraftChapterStatus =
  "empty" | "draft" | "needs_review" | "ready";

export type ConceptNoteGapSeverity = "critical" | "noncritical";
export type ConceptNoteGapState =
  "open" | "processing" | "resolved" | "dismissed" | "caveat";
export type ConceptNoteGapResolutionAction =
  | "answer"
  | "correction"
  | "not_a_gap"
  | "defer_as_caveat"
  | "evidence_update"
  | "partial_answer";

export interface ConceptNoteGapSuggestion {
  value: string;
  source_refs: string[];
}

export interface ConceptNoteGapResolution {
  resolution_id: string;
  action: ConceptNoteGapResolutionAction;
  answer: string | null;
  actor_user_id: string;
  source_refs: string[];
  created_at: string;
}

export interface ConceptNoteGap {
  gap_id: string;
  field_key: string;
  question: string;
  why_asking: string;
  severity: ConceptNoteGapSeverity;
  state: ConceptNoteGapState;
  suggestions: ConceptNoteGapSuggestion[];
  source_refs: string[];
  version: number;
  resolution: ConceptNoteGapResolution | null;
  /** Answers saved from the gap form for this open version, not in the draft yet. */
  answered_so_far?: string | null;
  created_at: string;
  updated_at: string;
}

export type ConceptNoteChapterValidationStatus =
  "ready" | "needs_review" | "incomplete";

export type ConceptNoteChapterValidationCheckStatus =
  "pass" | "warning" | "fail";

export type ConceptNoteChapterValidationFindingPhase =
  "completeness" | "consistency" | "evidence";

export type ConceptNoteChapterValidationFindingSeverity =
  "warning" | "blocking";

export interface ConceptNoteChapterValidationCheck {
  key: string;
  label?: string | null;
  status: ConceptNoteChapterValidationCheckStatus;
  message?: string | null;
}

export interface ConceptNoteChapterValidationEvidence {
  selected_source_label: string;
  source_location: string | null;
  claim_ref: string | null;
  quote_or_summary: string | null;
}

export interface ConceptNoteChapterValidationFinding {
  phase: ConceptNoteChapterValidationFindingPhase;
  category: string;
  severity: ConceptNoteChapterValidationFindingSeverity;
  message: string;
  suggested_action: string;
  involved_chapter_ids: string[];
  excerpts?: string[];
  evidence: ConceptNoteChapterValidationEvidence[];
}

export interface ConceptNoteChapterValidation {
  status: ConceptNoteChapterValidationStatus;
  is_stale: boolean;
  validated_revision_number: number | null;
  validated_at: string | null;
  checks: ConceptNoteChapterValidationCheck[];
  findings: ConceptNoteChapterValidationFinding[];
}

export interface ConceptNoteChapterValidationResponse extends ConceptNoteChapterValidation {
  chapter_id: string;
}

export interface ValidateConceptNoteChapterRequest {
  chapterId: string;
  runId: string;
}

export interface ConceptNoteDraftChapter {
  description?: string;
  chapter_id: string;
  template_section_id: string | null;
  title: string;
  position: number;
  status: ConceptNoteDraftChapterStatus;
  required: boolean;
  user_locked: boolean;
  body_markdown: string | null;
  gaps: ConceptNoteGap[];
  open_gap_count: number;
  caveat_count: number;
  revision_number: number | null;
  confirmed_body_markdown: string | null;
  confirmed_revision_number: number | null;
  validation?: ConceptNoteChapterValidation | null;
}

export interface ConceptNoteDraftState {
  run_id: string;
  status: ConceptNoteDraftRunStatus;
  completed_chapters: number;
  total_chapters: number;
  current_chapter_id: string | null;
  error_code: string | null;
  overview_pending?: boolean;
  chapters: ConceptNoteDraftChapter[];
}

/** Read-only view of a note for a collaborator with access to its city. */
export interface ConceptNotePreview {
  run_id: string;
  name: string;
  city_id: string;
  draft: ConceptNoteDraftState;
  proposals: EditProposal[];
}

export interface ConfirmConceptNoteChapterRequest {
  runId: string;
  chapterId: string;
  expectedRevision: number;
  idempotencyKey: string;
}

export interface InitialConceptNoteUpload {
  upload_id: string;
  filename: string;
  sha256: string;
  accepted?: boolean;
}

export interface StartConceptNoteRunRequest {
  initialUploads?: InitialConceptNoteUpload[];
  cityId: string;
  idempotencyKey: string;
  name: string;
  projectId?: string | null;
  funderId?: string | null;
  selectedFundingOpportunityId?: string | null;
  threadId?: string | null;
}

export type ConceptNoteUploadStatus =
  "queued" | "processing" | "ready" | "failed";
export type ConceptNoteSourceRole = "reference" | "climate_action_plan";

export interface ConceptNoteUploadResponse {
  uploadId: string;
  runId?: string;
  status: ConceptNoteUploadStatus;
  pageCount?: number | null;
  errorCode?: string;
  stage?: string;
  canRetry?: boolean;
  retryKind?: string | null;
  filename?: string;
  sourceLabel?: string | null;
  sourceRole?: ConceptNoteSourceRole;
  receivedAt?: string;
  completedAt?: string | null;
}

export interface ConceptNoteUploadRequest {
  cityId: string;
  formData: FormData;
  runId: string;
}

export interface ConceptNoteUploadStatusRequest {
  runId: string;
  uploadId: string;
}

export interface ConceptNoteWorkspaceSnapshot {
  edits?: EditProposal[];
  sequence: number;
  run?: ConceptNoteRun;
  draft?: ConceptNoteDraftState;
  upload?: ConceptNoteUploadResponse;
}

export interface ConceptNoteContextBundleRetryResponse {
  run_id: string;
  status: "queued";
}

export interface ConceptNoteContextBundleRefreshResponse {
  run_id: string;
  status: "queued" | "current" | "building";
}
