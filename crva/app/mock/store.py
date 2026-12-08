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
        ):
            getattr(self, name).clear()


store = Store()


def reset_store() -> None:
    """Reset the module-level store in place."""
    store.clear()
