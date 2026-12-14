import asyncio

import pytest

from app.mock import scenarios
from app.mock.scenarios import (
    resolve_scenario,
    run_status,
    simulate_latency,
    step_seconds,
)
from app.mock.store import reset_store, store
from scripts.export_openapi import build_openapi


@pytest.mark.parametrize(
    "elapsed,expected", [(0, "queued"), (2.5, "running"), (6, "completed")]
)
def test_run_status_happy(elapsed, expected):
    assert run_status(elapsed, 2, "happy") == expected


def test_run_status_failed_scenario_ends_failed():
    assert run_status(6, 2, "failed") == "failed"


def test_scenario_header_beats_env(monkeypatch):
    monkeypatch.setenv("CRVA_MOCK_SCENARIO", "slow")
    assert resolve_scenario("failed") == "failed"
    assert resolve_scenario(None) == "slow"
    assert resolve_scenario("bogus") == "happy"


def test_scenario_defaults_to_happy(monkeypatch):
    monkeypatch.delenv("CRVA_MOCK_SCENARIO", raising=False)
    assert resolve_scenario(None) == "happy"


def test_slow_multiplies_step(monkeypatch):
    monkeypatch.setenv("CRVA_MOCK_STEP_SECONDS", "2")
    assert step_seconds("slow") == 10


def test_step_default_is_two(monkeypatch):
    monkeypatch.delenv("CRVA_MOCK_STEP_SECONDS", raising=False)
    assert step_seconds("happy") == 2


def test_latency_zero_does_not_sleep(monkeypatch):
    async def boom(_):
        raise AssertionError("slept")

    monkeypatch.setattr(scenarios.asyncio, "sleep", boom)
    asyncio.run(simulate_latency("happy"))


def test_latency_slow_is_five_times(monkeypatch):
    monkeypatch.setenv("CRVA_MOCK_LATENCY", "1")
    monkeypatch.setattr(scenarios.random, "uniform", lambda a, b: 0.4)
    slept = []

    async def fake(s):
        slept.append(s)

    monkeypatch.setattr(scenarios.asyncio, "sleep", fake)
    asyncio.run(simulate_latency("slow"))
    asyncio.run(simulate_latency("happy"))
    assert slept == [2.0, 0.4]


def test_reset_store_clears_state():
    store.crvas["x"] = object()
    reset_store()
    from app.mock.store import store as fresh

    assert fresh.crvas == {}


def test_reset_is_off_by_default(raw_client, monkeypatch):
    monkeypatch.delenv("CRVA_MOCK_ALLOW_RESET", raising=False)
    store.crvas["x"] = {"city_id": "city-1"}
    assert raw_client.post("/mock/reset").status_code == 404
    assert "x" in store.crvas


def test_reset_with_flag_and_hidden_from_openapi(raw_client, monkeypatch):
    monkeypatch.setenv("CRVA_MOCK_ALLOW_RESET", "1")
    assert raw_client.post("/mock/reset").status_code == 204
    assert "/mock/reset" not in build_openapi()["paths"]
