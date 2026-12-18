"""Mock scenarios, latency simulation and run progression."""

import asyncio
import os
import random
from typing import Literal

from fastapi import Header

Scenario = Literal["happy", "slow", "failed", "no_evidence"]
RunStatus = Literal["queued", "running", "completed", "failed"]

_SCENARIOS = ("happy", "slow", "failed", "no_evidence")
_SLOW_FACTOR = 5


def resolve_scenario(header: str | None) -> Scenario:
    """Pick the scenario: request header, then CRVA_MOCK_SCENARIO, then happy."""
    value = header or os.environ.get("CRVA_MOCK_SCENARIO") or "happy"
    return value if value in _SCENARIOS else "happy"  # type: ignore[return-value]


def scenario(x_mock_scenario: str | None = Header(None)) -> Scenario:
    """FastAPI dependency resolving the active scenario."""
    return resolve_scenario(x_mock_scenario)


async def simulate_latency(scenario: Scenario) -> None:
    """Sleep 150-400 ms (x5 when slow); skipped when CRVA_MOCK_LATENCY=0."""
    if os.environ.get("CRVA_MOCK_LATENCY") == "0":
        return
    delay = random.uniform(0.15, 0.4)
    if scenario == "slow":
        delay *= _SLOW_FACTOR
    await asyncio.sleep(delay)


def step_seconds(scenario: Scenario) -> float:
    """Seconds per run step (CRVA_MOCK_STEP_SECONDS, default 2; x5 when slow)."""
    step = float(os.environ.get("CRVA_MOCK_STEP_SECONDS", "2"))
    return step * _SLOW_FACTOR if scenario == "slow" else step


def run_status(elapsed: float, step: float, scenario: Scenario) -> RunStatus:
    """Run status after `elapsed` seconds."""
    if elapsed < step:
        return "queued"
    if elapsed < 3 * step:
        return "running"
    return "failed" if scenario == "failed" else "completed"
