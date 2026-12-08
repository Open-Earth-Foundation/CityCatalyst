import json
from pathlib import Path

from scripts.export_openapi import build_openapi

ROOT = Path(__file__).resolve().parent.parent


def test_openapi_json_is_fresh():
    committed = json.loads((ROOT / "openapi.json").read_text())
    assert committed == build_openapi()
