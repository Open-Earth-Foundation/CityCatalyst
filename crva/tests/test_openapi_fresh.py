import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from scripts.export_openapi import build_openapi  # noqa: E402


def test_openapi_json_is_fresh():
    committed = json.loads((ROOT / "openapi.json").read_text())
    assert committed == build_openapi()
