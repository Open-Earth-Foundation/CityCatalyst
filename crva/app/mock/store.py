"""In-memory state for the mock service (single process, no locking)."""

import time
from collections.abc import Callable
from typing import Any


class Store:
    """Plain dicts holding every mock resource, plus an injectable clock."""

    def __init__(self, now: Callable[[], float] = time.monotonic) -> None:
        self.now = now
        self.crvas: dict[str, Any] = {}
        self.documents: dict[str, Any] = {}
        self.runs: dict[str, Any] = {}
        self.answers: dict[str, Any] = {}
        self.levels: dict[str, Any] = {}
        self.risks: dict[str, Any] = {}
        self.terms: dict[str, Any] = {}
        self.coverage: dict[str, Any] = {}
        self.versions: dict[str, Any] = {}

    def delete_document(self, document_id: str) -> None:
        """Remove a document and the extraction runs that read it."""
        self.documents.pop(document_id, None)
        for run_id in [
            r for r, run in self.runs.items() if run["document_id"] == document_id
        ]:
            del self.runs[run_id]

    def delete_crva(self, crva_id: str) -> None:
        """Remove a CRVA together with its documents, runs, coverage, answers, levels, risks, terms and versions."""
        self.crvas.pop(crva_id, None)
        for name in ("coverage", "answers", "levels", "risks", "terms", "versions"):
            getattr(self, name).pop(crva_id, None)
        for doc_id in [
            d for d, doc in self.documents.items() if doc["crva_id"] == crva_id
        ]:
            self.delete_document(doc_id)

    def clear(self) -> None:
        """Drop all resources and restore the default clock."""
        self.now = time.monotonic
        for name in (
            "crvas",
            "documents",
            "runs",
            "answers",
            "levels",
            "risks",
            "terms",
            "coverage",
            "versions",
        ):
            getattr(self, name).clear()


store = Store()


def reset_store() -> None:
    """Reset the module-level store in place."""
    store.clear()
