from fastapi import FastAPI

from app.routes import (
    assessment,
    coverage,
    documents,
    extraction,
    ops,
    reference,
    steps,
    terms,
)


def create_app() -> FastAPI:
    app = FastAPI(title="CRVA mock", version="0.1.0")

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(ops.router)
    # reference first: /crva/taxonomy and /crva/fields must match before /crva/{crva_id}.
    app.include_router(reference.router)
    app.include_router(assessment.router)
    app.include_router(documents.router)
    app.include_router(extraction.router)
    app.include_router(coverage.router)
    app.include_router(steps.router)
    app.include_router(terms.router)

    return app


app = create_app()
