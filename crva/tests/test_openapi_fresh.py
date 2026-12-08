import json
from pathlib import Path

from scripts.export_openapi import build_openapi

ROOT = Path(__file__).resolve().parent.parent


def test_openapi_json_is_fresh():
    committed = json.loads((ROOT / "openapi.json").read_text())
    assert committed == build_openapi()


def test_contract_has_33_operations_plus_health():
    paths = build_openapi()["paths"]
    operations = [
        (p, m)
        for p, item in paths.items()
        for m in item
        if m in {"get", "post", "put", "patch", "delete"}
    ]
    assert ("/health", "get") in operations
    assert not any(p.startswith("/mock") for p, _ in operations)
    assert len(operations) - 1 == 33
