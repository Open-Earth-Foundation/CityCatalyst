"""Request and response examples for the OpenAPI schema, taken from the Riverton fixtures.

Each constant is the wire (camelCase) form of one contract model; the model shows it
as `examples` in `openapi.json`. `tests/test_examples.py` checks that every example
validates against its model.
"""

DOC_ID = "3f2b8c1e-5a7d-4e2b-9c1a-2d4e6f8a0b1c"
RUN_ID = "7c9e1f3a-2b4d-4c6e-8a0b-1d3f5a7c9e2b"
CRVA_ID = "b1d2f3a4-5c6e-4f7a-8b9c-0d1e2f3a4b5c"

CITATION = {
    "kind": "document",
    "documentId": DOC_ID,
    "documentVersion": 1,
    "evidenceId": "ev_1",
    "page": 30,
    "pageEnd": 35,
    "quote": "Heatwaves, river floods and surface flooding after heavy rain are the main hazards facing the city.",
    "label": "CAP 2020 · p. 30–35",
}

CRVA_CREATE = {
    "cityId": "riverton",
    "title": "Riverton CRVA 2026",
    "mode": "clima",
    "aiConsent": True,
}

DOCUMENT_DETAILS = {
    "title": "Climate Action Plan 2020",
    "publisher": "City of Riverton",
    "year": 2020,
    "area": "riverton_city",
    "language": "en",
    "licence": "public",
    "covers": [4, 5, 6],
}

DOCUMENT = {
    "documentId": DOC_ID,
    "version": 1,
    "file": "climate_action_plan_2020.pdf",
    "details": DOCUMENT_DETAILS,
    "checks": [
        {
            "kind": "year",
            "ok": False,
            "message": "Older than 10 years; it may be out of date.",
        },
        {"kind": "area", "ok": True, "message": "Covers the city."},
        {"kind": "licence", "ok": True, "message": "Can be shared."},
    ],
    "latestRun": {"runId": RUN_ID, "status": "running", "error": None},
}

UPLOAD_ACCEPTED = {
    "document": {
        **DOCUMENT,
        "latestRun": {**DOCUMENT["latestRun"], "status": "queued"},
    },
    "source": {"documentId": DOC_ID, "version": 1},
    "jobs": [
        {
            "runId": RUN_ID,
            "categories": ["crva_risk_fields"],
            "adapter": {"id": "crva.risk_fields", "version": "0.1.0"},
            "status": "queued",
        }
    ],
}

EXTRACTION_RUN = {
    "runId": RUN_ID,
    "source": {"documentId": DOC_ID, "version": 1},
    "adapter": {"id": "crva.risk_fields", "version": "0.1.0"},
    "status": "completed",
    "error": None,
    "resultRef": f"extraction-result:{RUN_ID}",
    "reviewRequired": True,
    "counts": {"candidates": 14, "verified": 13, "needsReview": 1},
    "coverage": {
        "requestedScope": "full_document",
        "documentPages": 96,
        "modelReportedReviewed": 96,
        "pagesWithVerifiedEvidence": 11,
    },
}

EXTRACTION_RESULT = {
    "contractVersion": "1",
    "runId": RUN_ID,
    "source": {"documentId": DOC_ID, "version": 1},
    "adapter": {"id": "crva.risk_fields", "version": "0.1.0"},
    "observations": [
        {
            "observationId": "obs_1",
            "fieldId": "A1.1",
            "printed": {
                "value": "The plan covers the City of Riverton within its official administrative boundary."
            },
            "claimEvidence": {"value": "ev_1"},
            "verification": {"status": "verified"},
            "normalized": None,
        }
    ],
    "evidence": [
        {
            "id": "ev_1",
            "page": 8,
            "printedPageLabel": "8",
            "quote": "This plan covers the City of Riverton within its official administrative boundary.",
        }
    ],
    "coverage": {
        "requestedScope": "full_document",
        "documentPages": 96,
        "pagesRead": [8, 24],
        "fields": [
            {"fieldId": "A1.1", "state": "found"},
            {"fieldId": "A1.2a", "state": "not_found_in_scope"},
            {"fieldId": "C1.2a", "state": "ambiguous"},
            {"fieldId": "E1.1a", "state": "not_searched"},
        ],
        "state": "assessed_in_scope",
    },
    "issues": [
        {
            "id": "i1",
            "code": "quote_not_on_page",
            "observationId": None,
            "fieldId": "C1.2a",
            "page": 24,
            "quote": "Water pumping stations lose power within minutes of a grid failure.",
        }
    ],
    "qualityStatus": "needs_review",
    "lineage": {"ocrModel": "mistral-ocr-latest", "extractionModel": "gpt-5.6-luna"},
}

SOURCE_COVERAGE = {
    "rows": [
        {
            "n": 4,
            "name": "National climate framework: national adaptation plan, climate law, national risk method",
            "usualNames": ["NDC", "National Adaptation Plan (NAP)"],
            "helper": "Noah Kim (Legal dpt.)",
            "status": "covered",
            "matchedDocs": [DOC_ID],
            "notFoundIn": [],
        },
        {
            "n": 3,
            "name": "Socio-economic data",
            "usualNames": ["Census", "Household survey"],
            "helper": "Statistics office",
            "status": "pending",
            "matchedDocs": [],
            "notFoundIn": [],
        },
    ],
    "covered": 9,
    "total": 13,
    "validation": "completed",
}

SUGGESTIONS = {
    "step": "b12",
    "items": [
        {
            "key": "b12.riverton_city.hazards",
            "kind": "listItem",
            "value": "extreme_heat",
            "citation": CITATION,
            "noEvidence": False,
        },
        {
            "key": "b12.extreme_heat.description",
            "kind": "field",
            "value": "Heatwaves every summer since 2013, longer and hotter each decade.",
            "citation": {**CITATION, "page": 31, "pageEnd": None},
            "noEvidence": False,
        },
        {
            "key": "b12.drought.description",
            "kind": "field",
            "value": None,
            "citation": None,
            "noEvidence": True,
        },
    ],
}

TERMS_MAP_REQUEST = {"crvaId": CRVA_ID}

TERM_MAPPING = {
    "term": "Amenaza",
    "where": {"documentId": None, "page": 18},
    "ipccTerm": None,
    "kind": "riskConcept",
    "status": "choose",
    "choices": ["hazard", "risk"],
}

ANSWER = {
    "value": "Riverton lies on the Lowmoor estuary, with low-lying land along the river.",
    "origin": "aiDraft",
    "edited": False,
    "confirmed": False,
    "sourceLink": None,
}

KEY_RISK = {
    "id": "flooding_informal_settlements",
    "name": "Flooding of homes in informal settlements",
    "hazardIds": ["river_flood", "pluvial_flood"],
    "sectorIds": [],
    "groupIds": ["people_in_poverty"],
    "basisCells": [
        "c11.river_flood.people_in_poverty.impact",
        "c21.medium.river_flood.people_in_poverty.impact",
    ],
    "expertNote": None,
    "cascading": True,
    "linkedRiskIds": [],
}
