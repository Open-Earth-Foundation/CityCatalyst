# Prioritization Pipeline Description

This document explains, in plain language, how `hiap-meed` turns a city request into a ranked list of
mitigation actions. It is written for technical non-coders. It covers the two API calls, the weights and
fallbacks used across all scoring blocks, and what the ranking response contains.

Paths are relative to `hiap-meed/`. The exact formulas, inputs and evidence fields of each step are in the
module docstrings of the blocks, which are the source of truth for details:

| Step | Code |
| --- | --- |
| Hard Filter | [`blocks/hard_filter.py`](../app/modules/prioritizer/blocks/hard_filter.py) |
| Impact | [`blocks/impact.py`](../app/modules/prioritizer/blocks/impact.py) |
| Alignment | [`blocks/alignment.py`](../app/modules/prioritizer/blocks/alignment.py) |
| Feasibility | [`blocks/feasibility.py`](../app/modules/prioritizer/blocks/feasibility.py) |
| Final score, sorting and ranks | [`blocks/final_scoring.py`](../app/modules/prioritizer/blocks/final_scoring.py) |
| Default weights and mappings | [`scoring_config.py`](../app/modules/prioritizer/scoring_config.py) |
| Request and response fields | [`models.py`](../app/modules/prioritizer/models.py) |

Example requests are in `data/mock/prioritizer_exclusion_preview_request_mock.json` and
`data/mock/prioritizer_request_mock.json`.

## 1. Overview

`hiap-meed` has two related calls:

1. **Exclusion preview**, `POST /v1/prioritize/exclusions/preview`, takes raw exclusion preferences (sectors to
   avoid, co-benefits to avoid, optional free text) and returns a reviewable list of proposed excluded actions.
   Sector and co-benefit matching is deterministic; free text uses a guarded LLM only when it is enabled in
   `llm_config.yaml`.
2. **Ranking**, `POST /v1/prioritize`, accepts only confirmed action IDs in
   `requestData.cityDataList[].excludedActionIds[]` and does not reinterpret raw preferences.

The preview proposes exclusions; the ranking applies the confirmed ones. The two calls share no state: the
caller (the user, through the CityCatalyst frontend) reviews the proposal and sends the confirmed IDs with the
ranking request.

```mermaid
graph TD
  CityEmissions[(City emissions from the request)]
  ActionPathways[(Action Pathways Data)]
  LegalData[(Legal Assessments)]
  PolicyScores[(Action Policy Scores)]
  MitigationFeasibility[(Mitigation Feasibility Scores)]
  FinancialFeasibility[(Financial Feasibility Scores)]

  SelectedActions[Shared Mitigation Catalogue Selection]
  CityPrefs[City Preferences]
  ExclusionPrefs[Exclusion Preferences]
  Preview[Exclusion Preview]
  Confirmed[Confirmed excludedActionIds]
  HardFilter[Hard Filter Gate]
  Discard((Discarded Actions))
  Valid[Valid Actions for Scoring]

  Impact[Impact]
  Alignment[Alignment]
  Feasibility[Feasibility]

  WeightedSum[Weighted Sum]
  FinalList((Final Prioritized Action List))

  ActionPathways --> SelectedActions
  SelectedActions --> Preview
  ExclusionPrefs --> Preview
  Preview --> Confirmed
  SelectedActions --> HardFilter
  LegalData --> HardFilter
  Confirmed --> HardFilter

  HardFilter -- fails --> Discard
  HardFilter -- passes --> Valid

  Valid --> Impact
  Valid --> Alignment
  Valid --> Feasibility

  CityEmissions --> Impact
  ActionPathways --> Impact
  PolicyScores --> Alignment
  CityPrefs --> Alignment
  LegalData --> Feasibility
  MitigationFeasibility --> Feasibility
  FinancialFeasibility --> Feasibility

  Impact --> WeightedSum
  Alignment --> WeightedSum
  Feasibility --> WeightedSum

  WeightedSum --> FinalList
```

In words, for one city:

- Both calls start from the same catalogue: `select_prioritizable_actions()` in
  `app/services/action_pathways_api.py` keeps only actions typed as mitigation.
- The Hard Filter removes the confirmed exclusions and every action whose legal verdict category is `blocked`.
  A missing category does not block. If the legal source cannot be fetched, ranking stops with an error instead
  of continuing without the legal gate.
- Every remaining action receives an Impact, an Alignment and a Feasibility score in `0..1`. City emissions
  come from the request, summed per normalized `sector.subsector` key.
- The final score is the weighted sum of the three. Actions are sorted by final score; ties are broken by the
  pillar scores in order of descending final weight, then by `action_id`. The list is cut to `topN` (when omitted,
  `HIAP_MEED_TOP_N`, else `20`) and ranks are competitive (`1, 2, 2, 4`).
- Optional explanations are written after ranking (see [section 3](#3-ranking-response)).

## 2. Weights and fallbacks

The final score depends on two layers of weights. Defaults are in `scoring_config.py`. A request may override
the final pillar weights through `weightsOverride`; the override may be partial (missing keys come from the
defaults), and the resolved weights must be non-negative, use only the three pillar keys and sum to `1.0`.
The internal component weights are fixed in code.

```mermaid
%%{init: {"flowchart": {"nodeSpacing": 38, "rankSpacing": 48, "curve": "basis"}, "themeVariables": {"lineColor": "#7a7a7a"}} }%%
flowchart TD
    FS["Final Score"]
    FS -->|0.55| IMP["Impact Pillar"]
    FS -->|0.22| ALN["Alignment Pillar"]
    FS -->|0.23| FEA["Feasibility Pillar"]

    IMP -->|0.80| IMP_RED["Emissions Reduction Share of City Total"]
    IMP -->|0.20| IMP_TIME["Timeline Component"]

    IMP_TIME -->|1.0| IMP_T_SHORT["<5 years"]
    IMP_TIME -->|0.5| IMP_T_MED["5-10 years"]
    IMP_TIME -->|0.0| IMP_T_LONG[">10 years"]
    IMP_TIME -->|0.5| IMP_T_UNKNOWN["Missing / Unknown timeline"]

    IMP_RED --> IMP_BAND["Impact Text Multiplier"]
    IMP_BAND -->|0.2| BAND_VLOW["very low"]
    IMP_BAND -->|0.4| BAND_LOW["low"]
    IMP_BAND -->|0.6| BAND_MED["medium"]
    IMP_BAND -->|0.8| BAND_HIGH["high"]
    IMP_BAND -->|1.0| BAND_VHIGH["very high"]

    ALN -->|0.75| ALN_POL["Policy Component"]
    ALN -->|0.15| ALN_SEC["Sector Match Component"]
    ALN -->|0.05| ALN_COB["Co-benefit Preference Component"]
    ALN -->|0.05| ALN_TIME["Timeframe Preference Component"]

    ALN_POL -->|direct 0..1 input| POL_SCORE["policy_support_score"]
    POL_SCORE -->|fallback 0.0| POL_MISS["Missing policy score"]

    ALN_SEC -->|1.0| SEC_MATCH["Sector overlap with city preference"]
    ALN_SEC -->|0.0| SEC_NO["No sector overlap"]

    ALN_COB -->|normalize from -2..2 to 0..1| COB_NORM["Selected co-benefit impacts"]
    COB_NORM -->|0.0| COB_HARM["Most harmful aggregate"]
    COB_NORM -->|0.5| COB_NEUT["Neutral aggregate"]
    COB_NORM -->|1.0| COB_POS["Most beneficial aggregate"]
    ALN_COB -->|0.5| COB_NONE["No co-benefits selected"]

    ALN_TIME -->|1.0| ALN_TIME_EXACT["Exact timeframe match"]
    ALN_TIME -->|0.5| ALN_TIME_ADJ["Adjacent match"]
    ALN_TIME -->|0.0| ALN_TIME_FAR["Far mismatch"]
    ALN_TIME -->|0.5| ALN_TIME_NOPREF["Empty preferences / no_preference"]
    ALN_TIME -->|0.5| ALN_TIME_UNKNOWN["Missing / Unknown action timeline"]

    FEA -->|0.34| FEA_LEG["Legal Verdict Component"]
    FEA -->|0.33| FEA_MIT["Mitigation Feasibility Component"]
    FEA -->|0.33| FEA_FIN["Financial Feasibility Component"]

    FEA_LEG -->|direct 0..1 input| LEG_SCORE["verdictScore"]
    LEG_SCORE -->|0.5 fallback| LEG_MISS["Missing legal row or verdictScore"]

    FEA_MIT -->|direct 0..1 input| MIT_SCORE["action_score"]
    MIT_SCORE -->|0.5 fallback| MIT_MISS["Missing row or action_score"]

    FEA_FIN -->|direct 0..1 input| FIN_SCORE["financial_feasibility"]
    FIN_SCORE -->|route/reason retained| FIN_EVID["Compact finance evidence"]
    FIN_SCORE -->|0.5 fallback| FIN_MISS["Missing row or financial_feasibility"]
```

### Notes

- All block and component scores are in `0..1`; no run-relative max-normalization is applied.
- `0.5` is not universally neutral. It is the midpoint of the co-benefit component, which normalizes a signed
  `-2..2` scale, and it is used directly as the fallback for a missing legal, mitigation feasibility or financial
  feasibility row or score and for an unknown timeline.
- A missing policy support score counts as `0.0`, not `0.5`, because that component measures how much policy
  backs the action: no evidence means no support, not harm. An action outside the preferred sectors scores
  `0.0` on the sector component for the same reason.
- Impact emissions share uses scoring magnitude rather than raw signed inventory:
  - AFOLU `V.*` contributes `abs(totalEmissions)` in both the numerator and denominator.
  - Non-AFOLU subsectors contribute only when `totalEmissions > 0`.
  - This denominator is not the city's signed net emissions total; it is a ranking-only climate-relevant
    magnitude.
- Reduction share is the sum of matched true-subsector scoring magnitudes multiplied by the action's impact
  multiplier, divided by total city scoring magnitude. It is `0.0` for a zero denominator or no matches.
  Unknown impact labels raise an error.
- Co-benefit scoring averages over the selected supported keys; missing or null action impacts contribute raw
  `0` (normalized `0.5`). Co-benefits the city did not select do not count.
- Alignment timeframe uses the best selected match. Empty preferences or `no_preference` alone score `0.5`.
  With a known action timeline, a nonempty list containing only unsupported preferences scores `0.0`, despite
  the diagnostic label `neutral_no_supported_preference`. API requests are restricted to supported values.
- Timeline is scored differently in Impact and Alignment:
  - Impact uses intrinsic speed scoring.
  - Alignment uses match-to-city-preference scoring.

### Quick reading guide

- At default weights, Impact has the largest effect for an equal change in a pillar score; actual ranking
  influence also depends on how much each pillar score varies between actions.
- Inside Alignment, policy support dominates the other Alignment components.
- Alignment timeframe matters, but its effect on the final score is small relative to the Impact timeline.
- A missing Impact timeline receives the midpoint `0.5`: below a known short timeline and above a known long
  timeline.

## 3. Ranking response

The response shape is defined by `PrioritizerApiResponse`, `PrioritizerApiCityResult`, `RankedActionResult`,
`RemovedActionSummary` and `PrioritizationMetadata` in `models.py`. Each city result holds `locode`,
`ranked_action_ids`, `ranked_actions`, `removed_actions`, `metadata` and `warnings`. Rules a consumer needs that the models do not state:

- **Scores come first, explanations second.** Scores and ranks are final before the optional explanation stage
  runs, and explanations never change them.
- **`explanations` is `{}`** unless `requestData.createExplanations=true`, explanations are enabled in
  `llm_config.yaml`, and generation succeeds. When present, it maps language code to text.
- **Three-slot structure.** Each explanation is built from curated evidence in a fixed order:
  1. the impact driver, from the top matched inventory subsector and its share;
  2. the alignment driver, from policy support and the city's selected priorities;
  3. the single weakest feasibility component, or a supportive feasibility reason when feasibility is not a
     constraint.

  The text explains why the ranking looks the way it does and does not repeat the numeric scores already in the
  response.
- **Languages.** Canonical English is generated once, then the completed batch is translated into every
  requested non-English language. Recurring GPC, co-benefit, timeframe, feasibility, finance-route, score and
  legal-verdict labels come from `app/modules/prioritizer/translations.yaml`. `metadata.explanations.generated_languages`
  lists the languages actually returned.
- **Failure.** If English generation fails or times out, ranking still returns normally with `explanations={}`.
  If only translation fails, the English explanations remain and a warning is added.
- **Removed actions.** `removed_actions` is the frontend-facing list of actions removed before scoring. A
  legally blocked item has `removal_source = legal_hard_filter` and a `legal` object with the verdict, the public
  ownership and restriction categories and scores, their descriptions and the legal justification keyed by
  language, and the legal reference strings. `metadata.hard_filter_evidence_by_action_id` is the separate
  diagnostic trace of the Hard Filter for every action, not a display list.
- **Feasibility evidence.** `evidence_summary.feasibility` keeps `feasibility_score` at the top level and groups
  a compact subset under `legal`, `mitigation_feasibility` and `financial_feasibility`. The full component
  breakdown is only in the diagnostics artifact `NNN_feasibility.json`; resolve its name through `manifest.json`
  → `artifact_pointers.block_evidence.feasibility`.
- When explanation artifacts are enabled, the run folder stores `llm/explanations/en_prompt.txt`,
  `llm/explanation_translations_prompt.txt` (when translation produces a prompt) and `llm/explanations_io.json`.
