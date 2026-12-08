"""Document routes: upload a PDF, start its extraction run, edit and delete it."""

from datetime import UTC, datetime
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import ValidationError

from app.contract.documents import (
    Document,
    DocumentCheck,
    DocumentDetails,
    UploadAccepted,
)
from app.deps import city_id, require_bearer
from app.mock.fixtures.loader import load_fixture
from app.mock.scenarios import Scenario, scenario, simulate_latency
from app.mock.store import store
from app.routes.assessment import get_owned_crva
from app.routes.coverage import reset_validation
from app.routes.extraction import current_status, run_error

ADAPTER = {"id": "crva.risk_fields", "version": "0.1.0"}
CATEGORIES = ["crva_risk_fields"]
MAX_AGE_YEARS = 10
# Front-end answer on PR #3514 (8 Dec): a handful of documents per CRVA, no pagination; the cap is to confirm with product.
MAX_DOCUMENTS = 50
MAX_FILE_BYTES = 20 * 1024 * 1024  # the prototype accepts files up to 20 MB

router = APIRouter(
    tags=["documents"], dependencies=[Depends(require_bearer), Depends(city_id)]
)


def compute_checks(details: dict) -> list[dict]:
    """Quick checks on the details that were provided; absent details are skipped."""
    checks = []
    year = details.get("year")
    if year is not None:
        ok = year >= datetime.now(UTC).year - MAX_AGE_YEARS
        checks.append(
            {
                "kind": "year",
                "ok": ok,
                "message": (
                    "Published recently enough."
                    if ok
                    else f"Older than {MAX_AGE_YEARS} years; it may be out of date."
                ),
            }
        )
    if details.get("area") is not None:
        areas = {a["id"]: a for a in load_fixture("taxonomy")["areas"]}
        ok = areas.get(details["area"], {}).get("scope") != "wider"
        checks.append(
            {
                "kind": "area",
                "ok": ok,
                "message": (
                    "Covers the city."
                    if ok
                    else "Covers a wider area than the city; evidence may not be local."
                ),
            }
        )
    if details.get("licence") is not None:
        licences = {lic["id"]: lic for lic in load_fixture("taxonomy")["licences"]}
        ok = licences.get(details["licence"], {}).get("shareable") is not False
        checks.append(
            {
                "kind": "licence",
                "ok": ok,
                "message": (
                    "Can be shared."
                    if ok
                    else "The licence does not allow sharing this document."
                ),
            }
        )
    return checks


def build_document(doc: dict) -> dict:
    """The document payload with checks and latest run computed now."""
    runs = [r for r in store.runs.values() if r["document_id"] == doc["document_id"]]
    latest = runs[-1] if runs else None
    return {
        "document_id": doc["document_id"],
        "version": doc["version"],
        "file": doc["file"],
        "details": doc["details"],
        "checks": compute_checks(doc["details"]),
        "latest_run": (
            {
                "run_id": latest["run_id"],
                "status": current_status(latest),
                "error": run_error(latest),
            }
            if latest
            else None
        ),
    }


def get_owned_document(document_id: str, city: str) -> dict:
    """Return the stored document, or raise 404 if it is unknown or another city's."""
    doc = store.documents.get(document_id)
    crva = store.crvas.get(doc["crva_id"]) if doc else None
    if crva is None or crva["city_id"] != city:
        raise HTTPException(status_code=404, detail="Document not found")
    return doc


def prototype_details(filename: str) -> DocumentDetails:
    """Details of the prototype upload with this filename, else all null."""
    for upload in load_fixture("uploads"):
        if upload["file"] == filename:
            details = dict(upload["details"])
            return DocumentDetails.model_validate(details)
    return DocumentDetails()


@router.post(
    "/crva/{crva_id}/documents", response_model=UploadAccepted, status_code=202
)
async def upload_document(
    crva_id: str,
    file: UploadFile = File(...),
    details: str | None = Form(None),
    city: str = Depends(city_id),
    sc: Scenario = Depends(scenario),
) -> dict:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    if file.content_type != "application/pdf":
        raise HTTPException(status_code=422, detail="Only PDF files are accepted")
    if len(await file.read()) > MAX_FILE_BYTES:
        raise HTTPException(status_code=422, detail="Files are limited to 20 MB")
    if sum(d["crva_id"] == crva_id for d in store.documents.values()) >= MAX_DOCUMENTS:
        raise HTTPException(
            status_code=422,
            detail=f"A CRVA holds at most {MAX_DOCUMENTS} documents",
        )
    try:
        parsed = (
            DocumentDetails.model_validate_json(details)
            if details is not None
            else prototype_details(file.filename or "")
        )
    except ValidationError as exc:
        raise HTTPException(status_code=422, detail=f"Invalid details: {exc}") from exc
    doc = {
        "document_id": str(uuid4()),
        "crva_id": crva_id,
        "version": 1,
        "file": file.filename or "document.pdf",
        "details": parsed.model_dump(),
    }
    run = {
        "run_id": str(uuid4()),
        "document_id": doc["document_id"],
        "version": doc["version"],
        "adapter": ADAPTER,
        "scenario": sc,
        "created_at": store.now(),
    }
    store.documents[doc["document_id"]] = doc
    store.runs[run["run_id"]] = run
    return {
        "document": build_document(doc),
        "source": {"document_id": doc["document_id"], "version": doc["version"]},
        "jobs": [
            {
                "run_id": run["run_id"],
                "categories": CATEGORIES,
                "adapter": ADAPTER,
                "status": "queued",
            }
        ],
    }


@router.get("/crva/{crva_id}/documents", response_model=list[Document])
async def list_documents(
    crva_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> list[dict]:
    await simulate_latency(sc)
    get_owned_crva(crva_id, city)
    docs = [d for d in store.documents.values() if d["crva_id"] == crva_id]
    return [build_document(d) for d in reversed(docs)]


@router.get("/documents/{document_id}", response_model=Document)
async def get_document(
    document_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> dict:
    await simulate_latency(sc)
    return build_document(get_owned_document(document_id, city))


@router.patch("/documents/{document_id}", response_model=Document)
async def update_document(
    document_id: str,
    body: DocumentDetails,
    city: str = Depends(city_id),
    sc: Scenario = Depends(scenario),
) -> dict:
    await simulate_latency(sc)
    doc = get_owned_document(document_id, city)
    doc["details"] = {**doc["details"], **body.model_dump(exclude_unset=True)}
    reset_validation(doc["crva_id"])
    return build_document(doc)


@router.delete("/documents/{document_id}", status_code=204)
async def delete_document(
    document_id: str, city: str = Depends(city_id), sc: Scenario = Depends(scenario)
) -> Response:
    await simulate_latency(sc)
    get_owned_document(document_id, city)
    store.delete_document(document_id)
    return Response(status_code=204)
