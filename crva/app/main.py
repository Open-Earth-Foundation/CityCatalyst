from fastapi import FastAPI

from app.routes import ops


def create_app() -> FastAPI:
    app = FastAPI(title="CRVA mock", version="0.1.0")

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(ops.router)

    return app


app = create_app()
