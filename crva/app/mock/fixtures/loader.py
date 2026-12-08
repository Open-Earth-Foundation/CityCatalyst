"""Read the committed Riverton fixtures (see README.md in this folder)."""

import json
from functools import cache
from pathlib import Path
from typing import Any

FIXTURES = Path(__file__).resolve().parent / "riverton"


@cache
def load_fixture(name: str) -> Any:
    """Return the parsed ``riverton/<name>.json``.

    The result is cached and shared: copy it before changing it.
    """
    return json.loads((FIXTURES / f"{name}.json").read_text(encoding="utf-8"))
