"""Write the mock's OpenAPI document to crva/openapi.json.

Run from crva/: uv run python scripts/export_openapi.py
"""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.main import create_app  # noqa: E402


def build_openapi() -> dict:
    return create_app().openapi()


if __name__ == "__main__":
    out = ROOT / "openapi.json"
    out.write_text(
        json.dumps(build_openapi(), indent=2, sort_keys=True) + "\n", newline="\n"
    )
    print(f"Wrote {out}")
