# Mock fixtures

`riverton/` holds the only committed fixture set: Riverton (Meridia), the prototype lab's fictional demo city. Read them with `load_fixture(name)` from `loader.py`; the result is cached and shared, so copy it before changing it.

## Local city results (optional)

`local/` is gitignored and holds extraction results for Buenos Aires and Seattle. Make one from a `crva-eval` run with `uv run python scripts/convert_eval_run.py <run-1.json> buenos_aires` (or `seattle`). An upload whose file name matches `*buenos*aires*` or `*seattle*` then gets that result instead of Riverton's, through `extraction_for(filename)` in `loader.py`. Nothing in `local/` is committed.

The content comes from the CRVA prototype, Risk v1 (`modules/risk/v1/` on prototype-lab.openearth.dev), which records Brian Seba's CRVA V2 wireframes. It was translated once into JSON; the JSON is now the source of truth. Names of people are fictional. The prototype's chat (`CHAT`), quick answers (`QUICK`) and `evidence.json` (design notes) are not used.

## Files

| File | Origin in the prototype | Served by |
|---|---|---|
| `taxonomy.json` | `content.js`: `HAZARDS` + `MORE_HAZARDS`, `KEY_SECTORS` + `MORE_KEY_SECTORS`, `GROUP_OPTIONS`, `IPCC_TERMS`, `LEVELS` with `SCALE_GUIDE`, `TIMESCALES`, `SCENARIOS`, `AREAS`, `LANGUAGES`, `LICENCES`, `FEATURE_TYPES`, `EFFECTS`, the `HELPS`/`HOLDS` categories, `CORE_SOURCES` (the 13 essential sources) | `GET /crva/taxonomy` |
| `uploads.json` | `content.js` `UPLOADS`: the 6 files and their details. `details.covers` is what the city declares (`covers` plus `alsoDeclared`); `found` is what the check confirms, with the prototype's note | Upload checks of `POST /crva/{id}/documents` |
| `coverage.json` | Final state of the prototype's checklist (`rowState` in `index.js`) after all 6 uploads and a validation run | `GET /crva/{id}/source-coverage` |
| `terms.json` | `content.js` `TERMS` | `POST /terms/map` |
| `suggestions.json` | `content.js` step content, see below; figures from `data.json` | `GET /crva/{id}/suggestions` |
| `fields.json` | Every key pattern in `suggestions.json`, plus the levels Clima never drafts (`d1.{factor}.strength`, `e1.{keyRisk}.today`, `e1.{keyRisk}.in_2050`). Labels are the field slugs in words, a draft for product to check | `GET /crva/fields` |
| `extraction.json` | Synthetic #3504 checked result for the Climate Action Plan 2020, written from the same content | `GET /extraction-runs/{runId}/result` |

Sub-sector labels are the sub-sector's own name (Healthcare, not the prototype's "Critical & Social Infrastructure › Healthcare"). Taxonomy ids are slugs chosen for the contract (for example `extreme_heat`, `older_people`, `riverton_city`). Area `scope` is `city` for Riverton (city) and `wider` for every other area. A licence is `shareable` unless it is internal. `featureEffects` and `factorCategories` are extra lists that the natural features (A2.1) and adaptation factors (D1) need.

Files and documents are referenced by upload file name (`matchedDocs`, `notFoundIn`, `where.file`); the routes map them to document ids. `runId` and `source.documentId` in `extraction.json` are placeholders that the routes replace.

## Suggestions

`suggestions.json` maps each of the 19 steps (`a1` … `e2`) to its items `{key, kind, value, citation, noEvidence}`.

- Keys are `{step}.{entityId}.{field}`. Entity ids are taxonomy ids, one or two of them: `b12.extreme_heat.description`, `c11.extreme_heat.older_people.description`. City-wide fields use the area id `riverton_city`. E1 and E2 keys use a proposed key risk id (`e1.heat_illness_older_people.why_today`). B2.2, C2.1 and C2.2 keys put the scenario first, always `medium` (`b22.medium.extreme_heat.likelihood`).
- The proposed key risks (`e1.riverton_city.key_risks`) and adaptation factors (`d1.riverton_city.factors`) are list items whose `value` has an `id` and the saved shape (`KeyRisk`, `AdaptiveFactor`), plus a display extra (`description` of a factor). Each proposed key risk lists the C cells it rests on (`basisCells`); the flooding risk is proposed as cascading, with its `cascading_description` drafted.
- `kind: field` drafts one answer. `kind: listItem` drafts one element of a list answer: items sharing a key are the list, in order. `kind: evidence` is the "Sources say" note shown next to a level the city sets; its key is the level key (for example `b12.extreme_heat.likelihood`).
- Clima never sets a level. A level's drafted reason is the field `{level field}_reason` (for example `b12.extreme_heat.likelihood_reason`).
- `noEvidence: true` items have `value: null` and `citation: null`; the UI shows "No evidence found".
- Citations: `document` for a page of a source (ids left null; label, page and a short quote filled), `provided` for what OEF provides (census, boundary, hazard maps), `answer` for the city's own earlier answers.

Where the prototype drafts content:

| Step | Origin |
|---|---|
| a1 | Area description, the "Threat level" term |
| a21 | `LOCATION`, `FEATURES` (the riverside wetland reserve is left out: the user adds it in the prototype) |
| a22 | `data.json` population points; `STRONGER.a22` |
| a23 | `INDICATORS` with `data.json` values, `SOCIO` |
| a24 | `KEY_SECTORS` drafts, `STRONGER.a24` |
| a25 | `GROUPS` with `data.json` sizes, `STRONGER.a25`. Homeless people have no size source, so their size is `noEvidence` |
| b11 | `TEMP_ROWS`, `RAIN_ROWS`, `TRENDS`, `SEASONS` with `data.json` values |
| b12 | `HAZARD_DESC(S)`, `HAZARD_Q`, `HAZARD_REASONS` (today), `STRONGER.b12` |
| b21 | `SCENARIOS`, `FUT_TEMP`, `FUT_RAIN`, `MODELS` with `data.json` values |
| b22 | `HAZARD_REASONS` (2050), `HAZARD_Q_2050`, `DASH_HAZARDS` timescales, `STRONGER.b22` |
| c11, c12, c21, c22 | `IMPACT` for the first cell; `GROUPS`, `KEY_SECTORS`, `PRIORITY` and the chat for the others; `STRONGER.c12` with `data.json` values. Cells with nothing in the sources are `noEvidence` |
| c13, c23 | `AREAS_TODAY`, `AREAS_2050`, `AREAS_HIGH` |
| d1 | `HELPS`, `HOLDS` (the heat early warning system is left out: the user adds it in the prototype) |
| e1 | `KEY_RISKS`, plus the two `PRIORITY` risks E2 ranks (lost income for informal workers, heat in informal settlements): E2 ranks the E1 list |
| e2 | `PRIORITY` reasons, `STRONGER.e2` |

Quotes and page numbers are short synthetic text for Riverton, written to match the prototype's citations. Source labels follow the uploads: the prototype's "Weather observations 2024" and "Climate projections 2023" are cited as "Weather station records 2015–2024" and "Climate projections to 2050".
