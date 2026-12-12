"""Static contract between the deployed web app and Climate Advisor."""

from pathlib import Path
import re
import shlex
import unittest
from urllib.parse import urlsplit

import yaml


ROOT = Path(__file__).resolve().parents[2]


def load(path):
    return yaml.load((ROOT / path).read_text(encoding="utf-8"), Loader=yaml.BaseLoader)


def deployed_env(workflow, deployment):
    """Apply literal kubectl set env overrides to the deployment manifest."""
    containers = deployment["spec"]["template"]["spec"]["containers"]
    (container,) = [
        c for c in containers if c["name"] == deployment["metadata"]["name"]
    ] or containers
    values = {v["name"]: v.get("value") for v in container.get("env", [])}
    target = "deployment/" + deployment["metadata"]["name"]
    for job in workflow["jobs"].values():
        for step in job.get("steps", []):
            for line in step.get("run", "").replace("\\\n", " ").splitlines():
                if not line.lstrip().startswith("kubectl set env "):
                    continue
                # A GitHub expression is substituted before the shell sees the command.
                line = re.sub(r"\$\{\{\s*secrets\.(\w+)\s*\}\}", r"secret:\1", line)
                words = shlex.split(line)
                if words[:4] == ["kubectl", "set", "env", target]:
                    values.update(w.split("=", 1) for w in words[4:] if "=" in w)
    return values


class DeploymentContract(unittest.TestCase):
    def test_web_and_climate_advisor_share_environment(self):
        for env, workflow in [("dev", "develop"), ("test", "test"), ("prod", "tag")]:
            with self.subTest(environment=env):
                web_path = (
                    "k8s/test/cc-test-web-deploy.yml"
                    if env == "test"
                    else "k8s/cc-web-deploy.yml"
                )
                ca_path = f"climate-advisor/k8s/deployment-{env}.yml"
                service_path = f"climate-advisor/k8s/service-{env}.yml"
                web_workflow = f".github/workflows/web-{workflow}.yml"
                ca_workflow = f".github/workflows/climate-advisor-{workflow}.yml"
                web_job, ca_job = load(web_workflow), load(ca_workflow)
                ca = load(ca_path)
                web_env = deployed_env(web_job, load(web_path))
                ca_env = deployed_env(ca_job, ca)
                svc = load(service_path)
                url = urlsplit(web_env["CA_BASE_URL"])
                self.assertEqual(url.hostname, svc["metadata"]["name"])
                template = ca["spec"]["template"]
                selector = svc["spec"]["selector"]
                self.assertTrue(selector)
                self.assertLessEqual(
                    selector.items(), template["metadata"]["labels"].items()
                )
                port = url.port or {"http": 80, "https": 443}[url.scheme]
                (service_port,) = [
                    p
                    for p in svc["spec"]["ports"]
                    if int(p["port"]) == port and p.get("protocol", "TCP") == "TCP"
                ]
                target = service_port.get("targetPort", service_port["port"])
                container_ports = [
                    p
                    for c in template["spec"]["containers"]
                    for p in c.get("ports", [])
                ]
                self.assertTrue(
                    any(
                        target in (p["containerPort"], p.get("name"))
                        and p.get("protocol", "TCP") == "TCP"
                        for p in container_ports
                    )
                )
                self.assertEqual(ca_env["CC_BASE_URL"], web_env["HOST"])
                self.assertIn(urlsplit(web_env["HOST"]).scheme, {"http", "https"})
                self.assertTrue(urlsplit(web_env["HOST"]).hostname)
                self.assertEqual(
                    web_env["CC_SERVICE_API_KEY"], "secret:CC_SERVICE_API_KEY"
                )
                self.assertEqual(ca_env["CC_API_KEY"], web_env["CC_SERVICE_API_KEY"])


if __name__ == "__main__":
    unittest.main()
