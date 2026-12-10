# Detailed block architecture

## Implementation status

| Block        | Sub-feature                                    | Status                                           |
| ------------ | ---------------------------------------------- | ------------------------------------------------ |
| Exclusion Preview | Sector, co-benefit, and guarded free-text proposal | Implemented |
| Hard Filter  | Confirmed exclusion by `action_id`             | Implemented                                      |
| Hard Filter  | Legal verdict check                            | Implemented                                      |
| Impact       | GPC reference evidence collection              | Implemented                                      |
| Impact       | Subsector reduction share + timeline | Implemented                                      |
| Alignment    | Policy + sector + other components             | Implemented (`other` uses direct co-benefit selections plus normalized selected co-benefit scoring) |
| Feasibility  | Legal verdict score + mitigation feasibility + financial feasibility | Implemented                                      |
| Weighted Sum | Weighted aggregation, sort, rank, `top_n`      | Implemented                                      |

---

## Hard Filter Architecture

This block removes actions that are not eligible before any scoring happens. It applies two binary checks:

1. Confirmed city exclusions
2. Legal verdict screening (`blocked` actions are removed)

Biome filtering is intentionally not included yet. Missing legal rows and non-blocking categories remain eligible; failure to fetch the S3 legal source is an upstream dependency error, not permission to bypass legal screening.

### Inputs (and where they come from)

- **All mitigation actions**
  - Source: `Action` (core actions list)
- **Confirmed city exclusions**
  - Source: caller request `excludedActionIds[]`, usually confirmed after `POST /v1/prioritize/exclusions/preview`
  - Current behavior: each matching `action_id` is discarded before legal filtering
- **Legal assessment per action**
  - Source: legal assessments client payload (S3 by default, mock for fixtures), filtered by request `countryCode`

### Outputs

- **Filtered actions list**
  - Output: `Valid Actions for Scoring` (these proceed to Impact, Alignment, Feasibility)
- **Discarded actions**
  - Output: discarded due to exclusions or hard legal mismatch (useful for traceability and debugging)

```mermaid
graph TD
  ActionTbl[(Action)]
  Confirmed[(Frontend excludedActionIds)]
  LegalTbl[(ActionLegalAssessment<br/>country filtered)]

  Excl{Excluded by city?}
  Legal{Verdict category blocked?}

  DiscardExcl((Discarded<br/>Excluded))
  DiscardLegal((Discarded<br/>Legally blocked))
  Valid[Valid Actions for Scoring]

  ActionTbl --> Excl
  Confirmed -.-> Excl

  Excl -- Yes --> DiscardExcl
  Excl -- No --> Legal

  LegalTbl -.-> Legal

  Legal -- Yes --> DiscardLegal
  Legal -- No --> Valid
```

## Impact Architecture

Impact answers: **How much emissions reduction potential does this action have in this specific city?**

It combines:

- Subsector relevance (city emissions aggregated to the subsectors the action targets)
- Reduction potential band (band converted to a multiplier)
- Additive timeline component (20 percent of the Impact score)

### Inputs (and where they come from)

- City emissions, activity-level
  - Source: caller request `requestData.cityDataList[].cityEmissionsData.gpcData[*].activities[*].totalEmissions`
- Action to subsector targeting (`sector_number` plus `subsector_number` resolved to true `sector.subsector` keys)
  - Source: `Action.emissions`
- Reduction potential band
  - Source: `Action.emissions["impact_text"]` with configurable mapping (`very low` to `very high`)
- Timeline
  - Source: `Action.timelineForImplementation`
- Candidate actions (already hard-filtered)
  - Source: Hard Filter output: `Valid Actions for Scoring`

### Outputs

- Impact scores per action
  - Output: `Impact Scores` (one score per action, used in final ranking)
- Optional trace fields
  - Output: `Impact Evidence` (top contributing subsectors and multipliers)

Canonical score policy:

- Impact uses weighted-sum components in `0..1`.
- Canonical score formula:
  - `IMPACT_SCORE = (IMPACT_WEIGHT_REDUCTION_SHARE * reduction_component) + (IMPACT_WEIGHT_TIMELINE * timeline_component)`
- No run-relative max-normalization is applied.
- Negative `V.*` AFOLU inventory values remain valid input data, and Impact now scores AFOLU by absolute magnitude.
  - Subsector matching for Impact uses `abs(totalEmissions)` for AFOLU `V.*`.
  - The reduction denominator also includes `abs(totalEmissions)` for AFOLU `V.*`.
  - Non-AFOLU subsectors still require strictly positive city emissions.
  - This is intentional: AFOLU removals are not ignored, but negative non-AFOLU values still do not contribute to Impact scoring.
  - Net city emissions remain signed and can be negative; this denominator is a separate metric used only for ranking.
  - Conceptually, the denominator measures climate-relevant scoring magnitude, not signed net city emissions.

Current implementation detail:

- `impact_block_score = (0.80 x reduction_share_of_city_emissions) + (0.20 x timeline_score)`
- `reduction_share_of_city_emissions` is matched subsector scoring magnitude times the reduction band multiplier, divided by total city scoring magnitude (zero when the denominator is zero).
- Request activity emissions are summed under normalized outer GPC keys before matching. Semantic activity-to-action matching is not implemented: `ACTIVITY_DATA_LEVEL_MAPPING` enables diagnostic stub output without changing ranking.
- Timeline scores are `1.0` for `<5 years`, `0.5` for `5-10 years`, and `0.0` for `>10 years`; missing or unknown timelines use `0.5`.

```mermaid
graph TD
  Valid[(Valid Actions for Scoring)]
  CityReq[(Frontend city emissions by GPC ref)]
  MitMap[(Action.emissions)]
  ActionTbl[(Action)]

  Rel[Matched subsector emissions]
  Band[Reduction band multiplier]
  Time[Timeline component]

  Combine[Impact Score]
  ImpactOut[Impact Scores]
  ImpactExplain[Impact Evidence optional]

  Valid --> Rel
  CityReq -.-> Rel
  MitMap -.-> Rel

  MitMap -.-> Band
  ActionTbl -.-> Time

  Rel --> Combine
  Band --> Combine
  Time --> Combine

  Combine --> ImpactOut
  Combine -.-> ImpactExplain
```

---

## Alignment Architecture

Alignment answers: **Does this action align with what the city and policy environment are trying to achieve?**

It combines:

- Action policy scores (supports, targets, funds, constrains)
- City strategic preferences (priority sectors, timeframe preferences, and selected co-benefits)

Exclusions are handled in the Hard Filter stage, so Alignment only scores eligible actions.

### Inputs (and where they come from)

- Policy support score and signals
  - Source: city-scoped `GET /api/v1/cities/{locode}/action-policy-scores` (`policy_support_score`, `policy_evidence[]`), or `data/mock/action_policy_scores_api_mock.json` in mock mode
- City strategic preference sectors
  - Source: caller request `cityStrategicPreferenceSectors`
- City strategic preference timeframes
  - Source: caller request `cityStrategicPreferenceTimeframes`
- Action implementation timeline
  - Source: `Action.timelineForImplementation`
- City strategic preference co-benefit keys
  - Source: caller request `cityStrategicPreferenceCoBenefitKeys`, validated against the allowed co-benefit taxonomy
- Action sector mapping for city preference overlap
  - Source: `Action.emissions["sector_number"]`
- Candidate actions (already hard-filtered)
  - Source: `Valid Actions for Scoring`

Current weights are policy `0.75`, sector `0.15`, selected co-benefits (`other`) `0.05`, and timeframe `0.05`. Missing policy scores use `0.0`. Selected co-benefit numeric impacts are normalized from `[-2, 2]` to `[0, 1]`, with neutral `0.5` for missing values. Selection uses caller taxonomy keys directly, without LLM preference mapping.

### Outputs

- Alignment scores per action
  - Output: `Alignment Scores` (one score per action, used in final ranking)
- Optional trace fields
  - Output: `Alignment Evidence` (component values, weights, contributions, sector diagnostics, timeframe diagnostics, policy summaries, selected/scored co-benefits, and per-selection impact/match diagnostics)

```mermaid
graph TD
  Valid[(Valid Actions for Scoring)]
  PolicyScore[(ActionPolicyScore)]
  Pref[(CityStrategicPreferences)]
  ActionTbl[(Action)]

  Policy[Policy alignment score]
  PrefBoost[Preference boost score]

  Combine[Alignment Score]
  AlignOut[Alignment Scores]
  AlignExplain[Alignment Evidence optional]

  Valid --> Policy
  PolicyScore -.-> Policy

  Valid --> PrefBoost
  Pref -.-> PrefBoost
  ActionTbl -.-> PrefBoost

  Policy --> Combine
  PrefBoost --> Combine

  Combine --> AlignOut
  Combine -.-> AlignExplain
```

---

## Feasibility Architecture

Feasibility answers: **Can this city realistically implement this action?**

It combines:

- Legal feasibility using the direct legal verdict score
- Mitigation feasibility from the city-scoped action feasibility endpoint
- Financial feasibility from the city-scoped climate-finance endpoint

Blocked legal verdicts are enforced in the Hard Filter stage. Each Feasibility component uses neutral `0.5` when its action row or numeric score is missing; this does not suppress upstream legal-source fetch failures.

### Inputs (and where they come from)

- Legal assessment rows by action
  - Source: country-scoped S3 legal classification CSV mapped into internal legal records by action ID; `data/mock/actions_legal_api_mock.json` is the fixture alternative
- Legal verdict score used in scoring
  - Source: `verdictScore`
- Legal evidence fields
  - Source: `ownership*`, `restrictions*`, `legalJustification*`, `legalReferences`, and timestamps
- Mitigation feasibility scores for the city
  - Source: `GET /api/v1/cities/{locode}/action-mitigation-feasibility-scores?country_code=...` or `data/mock/action_mitigation_feasibility_scores_api_mock.json`, keyed by `src_action_id`
- Financial feasibility scores for the city
  - Source: `data/mock/action_financial_feasibility_scores_api_mock.json` or `GET /api/v1/cities/{locode}/climate-finance/feasibility?country_code=...`, keyed by `action_id`
  - Ranking consumes the compact batch score, route, reason, and links. The separate action-report flow fetches named finance opportunities and comparable projects through report context enrichment.
- Candidate actions (already hard-filtered)
  - Source: `Valid Actions for Scoring`

### Outputs

- Feasibility scores per action
  - Output: `Feasibility Scores` (one score per action, used in final ranking)
- Optional trace fields
  - Output: `Feasibility Evidence` (legal, mitigation, and financial component values; contribution weights; fallback diagnostics; compact route/reason/link evidence)

```mermaid
graph TD
  Valid[(Valid Actions for Scoring)]
  LegalRows[(Action legal assessments)]
  MitRows[(Action mitigation feasibility scores)]
  FinRows[(Action financial feasibility scores)]

  LegalSoft[Legal verdict component<br/>weight 0.34]
  MitFit[Mitigation feasibility component<br/>weight 0.33]
  FinFit[Financial feasibility component<br/>weight 0.33]

  Combine[Feasibility Score]
  FeasOut[Feasibility Scores]
  FeasExplain[Feasibility Evidence optional]

  Valid --> LegalSoft
  LegalRows -.-> LegalSoft

  Valid --> MitFit
  MitRows -.-> MitFit

  Valid --> FinFit
  FinRows -.-> FinFit

  LegalSoft --> Combine
  MitFit --> Combine
  FinFit --> Combine

  Combine --> FeasOut
  Combine -.-> FeasExplain
```

---

## Weighted Sum Architecture

This step combines the three pillar scores into a single ranking score and produces the prioritized list.

### Inputs (and where they come from)

- Impact scores
  - Source: Impact block output: `Impact Scores`
- Alignment scores
  - Source: Alignment block output: `Alignment Scores`
- Feasibility scores
  - Source: Feasibility block output: `Feasibility Scores`
- Weights
  - Source: `app/modules/prioritizer/scoring_config.py`; defaults are Impact `0.55`, Alignment `0.22`, Feasibility `0.23`. Request overrides must use supported non-negative weights summing to `1.0`.
- Candidate actions
  - Source: `Valid Actions for Scoring`

Sorting uses final score descending, then pillar scores in descending weight priority, then action ID ascending. `topN` truncates before competitive ranks are assigned (equal final scores share ranks, e.g. `1, 2, 2, 4`). The default size is `20`, configurable with `HIAP_MEED_TOP_N`.

### Outputs

- Final prioritized action list
  - Output: `ranked_action_ids` plus `ranked_actions[]` payload items containing `rank`, pillar scores, final score, compact `evidence_summary`, and optional explanations keyed by language
  - Explanation shape: one canonical English batch is generated from the fixed impact-driver, alignment-driver, and feasibility-driver structure, then translated into requested non-English languages; recurring labels come from `app/modules/prioritizer/translations.yaml`, while official names retain their source form
- Feasibility diagnostics artifact
  - Output: the event-indexed `NNN_feasibility.json` (resolve its filename through `manifest.json` → `artifact_pointers.block_evidence.feasibility`) with the full grouped feasibility breakdown under `legal`, `mitigation_feasibility`, and `financial_feasibility`
  - API contrast: `ranked_actions[].evidence_summary.feasibility` uses the same grouped top-level component keys, but only includes the compact response subset plus `feasibility_score`

```mermaid
graph TD
  Valid[(Valid Actions for Scoring)]
  Impact[Impact Scores]
  Align[Alignment Scores]
  Feas[Feasibility Scores]
  Weights[(Weights)]

  Final[Final Score]
  Rank[Rank actions]
  Out[Final Prioritized Action List]

  Impact --> Final
  Align --> Final
  Feas --> Final
  Weights -.-> Final

  Final --> Rank
  Valid -.-> Rank

  Rank --> Out
```
