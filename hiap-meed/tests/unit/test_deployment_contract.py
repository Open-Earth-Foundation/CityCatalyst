"""Deployment contract: report-serving pods never receive the OpenRouter key.

OPENROUTER_API_KEY is only for the release-time authority-scope job
(app/scripts/generate_authority_scope_sidecar.py). The API pods deployed from
hiap-meed/k8s and the hiap-meed GitHub workflows must not get it.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from pathlib import Path

import pytest
import yaml

SERVICE_ROOT = Path(__file__).resolve().parents[2]
REPO_ROOT = SERVICE_ROOT.parent
FORBIDDEN_ENV_VAR = "OPENROUTER_API_KEY"
FIX = (
    f"Remove {FORBIDDEN_ENV_VAR} from report-serving deployments: only the "
    "release job that runs app.scripts.generate_authority_scope_sidecar may "
    "receive it, and it must not be wired into the API pods."
)

DEPLOYMENT_FILES = sorted((SERVICE_ROOT / "k8s").glob("deployment-*.yml"))
WORKFLOW_FILES = sorted((REPO_ROOT / ".github" / "workflows").glob("hiap-meed-*.yml"))


def _container_env_names(document: dict) -> Iterator[str]:
    pod_spec = document.get("spec", {}).get("template", {}).get("spec", {})
    for container in pod_spec.get("containers", []) + pod_spec.get("initContainers", []):
        for entry in container.get("env", []) or []:
            yield entry["name"]
        for source in container.get("envFrom", []) or []:
            # A whole ConfigMap/Secret could carry the key without naming it here.
            yield f"envFrom:{source}"


def _kubectl_set_env_names(script: str) -> Iterator[str]:
    joined = script.replace("\\\n", " ")
    for line in joined.splitlines():
        if "kubectl set env" in line:
            yield from re.findall(r"\b([A-Z][A-Z0-9_]*)=", line)


def test_deployment_and_workflow_files_exist() -> None:
    assert DEPLOYMENT_FILES, "No hiap-meed/k8s/deployment-*.yml found; update this test."
    assert WORKFLOW_FILES, "No .github/workflows/hiap-meed-*.yml found; update this test."


@pytest.mark.parametrize("path", DEPLOYMENT_FILES, ids=lambda p: p.name)
def test_k8s_deployments_do_not_inject_openrouter_key(path: Path) -> None:
    names = [
        name
        for document in yaml.safe_load_all(path.read_text(encoding="utf-8"))
        if document and document.get("kind") == "Deployment"
        for name in _container_env_names(document)
    ]
    assert names, f"{path.name}: no container env found; the parser needs updating."
    assert FORBIDDEN_ENV_VAR not in names, f"{path.name} sets {FORBIDDEN_ENV_VAR}. {FIX}"
    env_from = [name for name in names if name.startswith("envFrom:")]
    assert not env_from, (
        f"{path.name} uses envFrom ({env_from}); list variables explicitly so the "
        f"absence of {FORBIDDEN_ENV_VAR} stays checkable."
    )


@pytest.mark.parametrize("path", WORKFLOW_FILES, ids=lambda p: p.name)
def test_workflows_do_not_give_openrouter_key_to_hiap_meed(path: Path) -> None:
    workflow = yaml.safe_load(path.read_text(encoding="utf-8"))
    problems = []
    if FORBIDDEN_ENV_VAR in (workflow.get("env") or {}):
        problems.append("workflow env")
    for job_name, job in (workflow.get("jobs") or {}).items():
        if FORBIDDEN_ENV_VAR in (job.get("env") or {}):
            problems.append(f"job {job_name} env")
        for step in job.get("steps") or []:
            label = f"job {job_name}, step {step.get('name', '?')!r}"
            if FORBIDDEN_ENV_VAR in (step.get("env") or {}):
                problems.append(f"{label} env")
            if FORBIDDEN_ENV_VAR in _kubectl_set_env_names(step.get("run") or ""):
                problems.append(f"{label} kubectl set env")
    assert not problems, f"{path.name} passes {FORBIDDEN_ENV_VAR}: {problems}. {FIX}"
