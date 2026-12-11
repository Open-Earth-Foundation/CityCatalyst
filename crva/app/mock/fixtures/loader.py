"""Read the committed Riverton fixtures (see README.md in this folder)."""

import copy
import json
import re
from functools import cache
from pathlib import Path
from typing import Any

FIXTURES = Path(__file__).resolve().parent / "riverton"
LOCAL = Path(__file__).resolve().parent / "local"

# File name pattern -> local fixture file (gitignored, made by scripts/convert_eval_run.py).
LOCAL_CITIES = (
    (re.compile(r"buenos.*aires", re.IGNORECASE), "buenos_aires.json"),
    (re.compile(r"seattle", re.IGNORECASE), "seattle.json"),
)


@cache
def load_fixture(name: str) -> Any:
    """Return the parsed ``riverton/<name>.json``.

    The result is cached and shared: copy it before changing it.
    """
    return json.loads((FIXTURES / f"{name}.json").read_text(encoding="utf-8"))


def extraction_for(filename: str) -> dict:
    """The extraction result for an uploaded file name, as a fresh copy.

    A local Buenos Aires or Seattle result wins when its file exists and the
    name matches; every other upload gets the Riverton result.
    """
    for pattern, local_name in LOCAL_CITIES:
        path = LOCAL / local_name
        if pattern.search(filename) and path.is_file():
            return json.loads(path.read_text(encoding="utf-8"))
    return copy.deepcopy(load_fixture("extraction"))
