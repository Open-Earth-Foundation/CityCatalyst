# API Response Semantics — Draft v2 Conformance Standard

> **Status: Draft.** This is a working proposal for the future v2 contract. It may change before
> the first public v2 endpoint is released. There is currently no public `/api/v2` surface.

This document proposes what the **response body** of a future v2 CityCatalyst Global API
endpoint must contain. [`api-design.md`](./api-design.md) governs the *outside* of an endpoint —
URLs, versioning, parameters, errors. This document covers the *inside* — the shape and meaning
of what comes back. It works alongside [`data-model-design.md`](./data-model-design.md), which
prescribes the provenance requirements this proposal surfaces. These are standards, not a
claim that every existing table or endpoint already conforms.

It proposes what **v2** will mean. Once the standard is approved, conformance will be the bar an
endpoint must clear before it can live under `/api/v2`.

---

## Guiding Principle

**Meaning is a property of the data, not a feature of the client.**

A bare number is not an answer. `1234567` is meaningless until you know it is tonnes of CO₂e,
Scope 1 stationary energy, 2022, AR5, from a named source. Today that context lives in field
names, URL segments, and tribal knowledge — so every consumer (the app, a notebook, the MCP
server, the next integration) has to reconstruct it, and they do so inconsistently.

The fix is to make every value **self-describing**: it travels with its unit, its calculation
context, its provenance, and — when absent — the reason it is absent. The API states the meaning
once; every consumer reads it the same way.

This is the intended direction for the contract; the details remain open to refinement while
the standard is in draft.

---

## What "v2" Means

`v2` will be **neither a folder nor a per-endpoint counter**. It will name a contract generation
and act as a quality mark. Everything eventually published under `/api/v2` must
conform to the approved standard. An endpoint will become v2 when it passes the
[Draft Conformance Checklist](#draft-conformance-checklist), not merely when it is moved.

- There will be one clean contract generation. Consumers will be able to point at `/api/v2` and
  know what they get.
- Under the proposed rollout, `v0` and `v1` remain live with their contracts frozen for existing
  consumers (e.g. HIAP). They are *the old API*,
  not "resource X's version." No consumer is forced to migrate on our schedule.
- After the first conforming endpoint is released, other endpoints can join `/api/v2`
  incrementally, resource by resource. Until an endpoint conforms, it stays where it is.

A version bump is still triggered only by a breaking change, per `api-design.md`. The point of v2
is that the break is *intentional and uniform*: it is the move to self-describing responses.

**Open policy decision:** the proposed indefinite preservation of v0/v1 above differs from
`api-design.md`'s deprecation-window and removal policy. This draft does not override that
policy; approving a v2 rollout must reconcile the two before a sunset is announced.

---

## The Reference Observation

Every measured value a v2 endpoint returns is an **Observation**: a value plus the envelope that
makes it interpretable. JSON keys are `camelCase` per `api-design.md`. Numeric values are JSON
numbers, never strings.

```jsonc
{
  "value": 1234567.0,         // JSON number, never a string
  "unit": "tCO2e",            // explicit unit — required on every measured value
  "gwp": "ar5",               // calculation context, echoed (not just accepted as input)
  "timeHorizonYears": 100,    // disambiguates co2eq_100yr vs co2eq_20yr in the payload, not the key name
  "dataQuality": "medium",    // the gpc_quality / DQ flag, surfaced
  "notationKey": null         // null when a real value exists; otherwise a NotationKey object (below)
}
```

When there is **no value**, `value` is `null` and `notationKey` carries the reason. A missing
value must be self-explaining — never an ambiguous `0`, `""`, `"empty"`, or a bare `404`:

```jsonc
{
  "value": null,
  "unit": "tCO2e",
  "gwp": "ar5",
  "timeHorizonYears": 100,
  "dataQuality": null,
  "notationKey": {
    "key": "NO",
    "name": "not-occurring",
    "reason":      { "en": "The activity does not occur within the city", "pt": "...", "es": "..." },
    "explanation": { "en": "No facilities found within the city boundary",  "pt": "...", "es": "..." }
  }
}
```

> The legacy `NO` lookup exists in `routes/legacy/ghgi_notation_key.py`, with
> `notation_key`, `notation_key_name`, `unavailable_reason`, and `unavailable_explanation`
> fields (including French translations). The shape above is a proposed v2 mapping, not
> its current response; that route does not implement `IE` or `NE`. v2 would fold the
> notation key **into** the observation rather than requiring a second call. `null`, `0`,
> `"empty"`, and a notation key are four distinct meanings in GHG accounting; the response must
> keep them distinct.

---

## The Response Envelope

The draft v2 response wraps observations in two blocks: `meta` (what was asked) and `data` (what
was found, including where it came from).

```jsonc
{
  "meta": {
    "generatedAtUtc": "2026-06-26T10:00:00Z",
    "endpoint": "/api/v2/cities/BRSER/emissions",
    "request": {                       // echo the resolved request so the body is self-identifying
      "datasourceName": "SEEG",
      "emissionsYear": 2022,
      "gpcRef": "II.1.1",
      "gwp": "ar5"
    }
  },
  "data": {
    "actorId": "BR SER",
    "gpcReferenceNumber": "II.1.1",
    "reportingYear": 2022,
    "total": {                         // an Observation
      "value": 1234567.0,
      "unit": "tCO2e",
      "gwp": "ar5",
      "timeHorizonYears": 100,
      "dataQuality": "medium",
      "notationKey": null
    },
    "gases": [                         // per-gas Observations, same envelope
      { "gas": "CO2", "mass": { "value": 1200000.0, "unit": "t" }, "co2eq": { "value": 1200000.0, "unit": "tCO2e", "timeHorizonYears": 100 } }
    ],
    "provenance": {                    // resolved from release_id -> modelled.dataset_release
      "releaseId": "…",
      "publisherId": "…",
      "datasetId": "…",
      "versionLabel": "2023.1",
      "sourceUrl": "https://…",
      "retrievedAt": "2025-09-01T00:00:00Z",
      "isLatest": true
    }
  }
}
```

Provenance is never invented at the API layer. It is read from the `release_id` →
`modelled.dataset_release` chain that `data-model-design.md` prescribes for every externally sourced
data-bearing row. Existing schema gaps do not waive this requirement. The current
`db/provenance.py` helper returns a smaller, snake_case metadata block and would need
extending or adapting to produce this proposed envelope. If a row cannot be traced to a
release, that is a data-model gap to fix, not a field to fabricate.

---

## Anti-Pattern → v2 (emissions)

The current emissions endpoint (`routes/legacy/ghgi_emissions.py`) is the canonical thing v2 fixes:

```jsonc
// Current v1 totals excerpt — string values, no release provenance or explicit total units
{
  "totals": { "emissions": {
    "co2eq_100yr": "1234567",   // string; unit only implied by the key; no source; no quality echoed cleanly
    "co2eq_20yr":  "1500000",
    "gpc_quality": ""
  } },
  "records": [ … ]
}
```

Versus a conforming v2 body (above): typed numbers, explicit `unit`, `gwp`/`timeHorizonYears` in
the payload, `dataQuality` as a real value, `provenance` resolved from the release, notation key
folded in, request echoed in `meta`.

Some legacy endpoints already contain useful pieces of this proposal, such as typed values,
release-based provenance, and a `meta` block. They can inform the design, but no legacy endpoint
defines the future v2 contract.

---

## Draft Conformance Checklist

Before an endpoint is published under `/api/v2`, the final version of this checklist must be
approved and every item must hold.

1. **URL & params** follow `api-design.md` grammar — resource nouns, path identifies / query
   filters, no path-packed filter lists (e.g. not `/source/{ds}/{gran}/{actor}/{gpc}/{year}`).
2. **JSON keys are `camelCase`**, consistently, across the whole body.
3. **Numeric values are JSON numbers**, never strings.
4. **Every measured value carries an explicit `unit`.** No unit-by-field-name.
5. **Calculation context is echoed in the payload** where it affects the value — `gwp`,
   `timeHorizonYears` — not only accepted as input.
6. **Provenance is present and resolved.** Every data row traces to a `modelled.dataset_release`
   (`releaseId` plus the resolved publisher / `versionLabel` / `sourceUrl` / `retrievedAt`).
7. **The datasource/dataset is registered in the catalog** and the endpoint is discoverable
   through it. (This is the gap on newer tables — closing it is part of becoming v2.)
8. **Missing data uses notation keys, not ambiguity.** No bare `0`, `""`, `"empty"`, or
   unexplained `404` where a notation key (`NO` / `IE` / `NE`) carries the real meaning.
9. **A `meta` block echoes the resolved request** — `endpoint`, `request`/filters,
   `generatedAtUtc` — so a detached response identifies itself.
10. **Errors follow `api-design.md`** — `404` for not-found / no-data, `400` for invalid params,
    a `detail` body; never `200` with a null payload.

---

## Why This Comes Before the MCP

The MCP server's quality is capped by this contract. If the API emits self-describing
observations, the MCP becomes a thin, faithful pass-through — it surfaces meaning instead of
manufacturing it, and so does every other consumer. Each line of the checklist above is a piece
of "meaning" the MCP (and the app, and any notebook) gets for free. Build the standard first; the
MCP then inherits it.

---

## Migration Pointer

The proposed rollout uses a strangler approach, frozen v0/v1 contracts, first-slice selection,
and MCP-on-the-slice proof. These are intentions, not evidence of a deployed v2 or MCP. The first public v2
resource should be selected only after the guidelines are approved and a versioned dataset is ready to validate the contract end to end.
