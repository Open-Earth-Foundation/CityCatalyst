"""Offline regression tests for incremental conventions and baseline enforcement."""

import importlib.util
import json
from pathlib import Path
import subprocess
import shutil
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[3]


def load_module(name, path):
    """Load a repository helper without executing its CLI."""
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


incremental = load_module("incremental", ".github/scripts/check-python-conventions.py")
ratchet = load_module("ratchet", "tools/ruff_ratchet.py")


class PackagePolicyTests(unittest.TestCase):
    """Retain namespace packages in HIAP while enforcing other service packages."""

    def test_existing_hiap_namespace_package_can_change_first_line(self):
        with tempfile.TemporaryDirectory() as directory:
            with patch.object(
                Path, "read_text", return_value='"""Changed header."""\n'
            ):
                for service, expected in [
                    ("hiap", []),
                    ("hiap-meed", ["add a package initializer"]),
                ]:
                    path = Path(service) / directory.lstrip("/") / "module.py"
                    errors = incremental.check_package(path, {1})
                    self.assertEqual(len(errors), len(expected))
                    for message in expected:
                        self.assertIn(message, errors[0])


class PrintPolicyTests(unittest.TestCase):
    """The incremental Ruff policy agrees with HIAP's existing CLI exceptions."""

    def test_hiap_progress_tools_may_print_but_service_modules_may_not(self):
        command = (
            [shutil.which("ruff")]
            if shutil.which("ruff")
            else ["uvx", "--offline", "ruff==0.17.6"]
        )
        for path, expected in [
            ("hiap/app/cap_off_app/probe.py", 0),
            ("hiap/app/plan_creator_bundle/plan_creator_legacy/probe.py", 0),
            ("hiap/app/prioritizer/probe.py", 1),
        ]:
            with self.subTest(path=path):
                result = subprocess.run(
                    [
                        *command,
                        "check",
                        "--no-cache",
                        "--config",
                        str(ROOT / ".github/ruff-conventions.toml"),
                        "--stdin-filename",
                        path,
                        "-",
                    ],
                    cwd=ROOT,
                    input='print("progress")\n',
                    text=True,
                    capture_output=True,
                )
                self.assertEqual(
                    result.returncode, expected, result.stdout + result.stderr
                )
                if expected:
                    self.assertIn("T201", result.stdout)


class BaselineGrowthTests(unittest.TestCase):
    """A rewritten baseline cannot authorize new lint violations."""

    def compare(self, current, previous, allow_initial=False):
        with patch.object(ratchet.subprocess, "check_output", return_value=str(ROOT)):

            def run(args, **kwargs):
                if args[1] == "show":
                    return subprocess.CompletedProcess(
                        args,
                        128 if previous is None else 0,
                        "" if previous is None else json.dumps(previous),
                        "missing",
                    )
                return subprocess.CompletedProcess(args, 0, "", "")

            with patch.object(ratchet.subprocess, "run", side_effect=run):
                ratchet.check_baseline_growth(
                    current, ROOT / "hiap", "base", allow_initial
                )

    def test_counts_can_only_stay_or_shrink(self):
        self.compare({"old.py::F401": 1}, {"old.py::F401": 2})
        self.compare({}, {"old.py::F401": 2})

    def test_rewritten_existing_count_cannot_grow(self):
        with self.assertRaisesRegex(SystemExit, "allowances increased"):
            self.compare({"old.py::F401": 3}, {"old.py::F401": 2}, True)

    def test_new_baseline_key_is_rejected(self):
        with self.assertRaisesRegex(SystemExit, "allowances increased"):
            self.compare({"new.py::F401": 1}, {"old.py::F401": 2})

    def test_initial_adoption_requires_explicit_flag(self):
        with self.assertRaisesRegex(SystemExit, "initial adoption requires"):
            self.compare({"old.py::F401": 2}, None)
        self.compare({"old.py::F401": 2}, None, True)

    def test_invalid_base_fails_even_with_initial_flag(self):
        with patch.object(
            ratchet.subprocess,
            "run",
            side_effect=subprocess.CalledProcessError(128, "git"),
        ):
            with self.assertRaises(subprocess.CalledProcessError):
                ratchet.check_baseline_growth({}, ROOT / "hiap", "invalid", True)

    def test_cli_checks_committed_baseline_even_when_findings_match(self):
        with tempfile.TemporaryDirectory() as directory:
            service = Path(directory)
            (service / "ruff-baseline.json").write_text('{"new.py::F401": 1}')
            args = type(
                "Args",
                (),
                {
                    "service_dir": service,
                    "base": "base",
                    "update": False,
                    "allow_initial_baseline": True,
                },
            )()
            with (
                patch.object(ratchet, "parse_args", return_value=args),
                patch.object(ratchet, "run_ruff", return_value=[]),
                patch.object(
                    ratchet, "count_findings", return_value={"new.py::F401": 1}
                ),
                patch.object(
                    ratchet, "check_baseline_growth", side_effect=SystemExit("growth")
                ) as check,
            ):
                with self.assertRaisesRegex(SystemExit, "growth"):
                    ratchet.main()
                check.assert_called_once_with(
                    {"new.py::F401": 1}, service, "base", True
                )


class InlineBaselineTests(unittest.TestCase):
    """Convention-test constants are checked without importing their source."""

    def compare(self, current, previous, allow_initial=False):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            service = root / "service"
            service.mkdir()
            (service / "agent_conventions.py").write_text(current, encoding="utf-8")
            with (
                patch.object(
                    ratchet.subprocess, "check_output", return_value=str(root)
                ),
                patch.object(
                    ratchet.subprocess,
                    "run",
                    return_value=subprocess.CompletedProcess("git", 0, previous, ""),
                ),
            ):
                ratchet.check_inline_baseline_growth(service, "base", allow_initial)

    def test_existing_entries_can_shrink(self):
        self.compare("ITEM_BASELINE = ['old']", "ITEM_BASELINE = ['old', 'fixed']")

    def test_new_entry_is_rejected_even_with_initial_flag(self):
        with self.assertRaisesRegex(SystemExit, "baseline .* increased"):
            self.compare(
                "ITEM_BASELINE = ['old', 'new']", "ITEM_BASELINE = ['old']", True
            )

    def test_constructors_and_tuple_pairs_are_resolved(self):
        self.compare(
            "ITEM_BASELINE = frozenset({('file.py', 'key')})",
            "ITEM_BASELINE = sorted([('file.py', 'key'), ('old.py', 'key')])",
        )
        with self.assertRaisesRegex(SystemExit, "baseline .* increased"):
            self.compare(
                "ITEM_BASELINE = set([('new.py', 'key')])",
                "ITEM_BASELINE = frozenset({('file.py', 'key')})",
            )

    def test_count_dictionary_cannot_increase(self):
        with self.assertRaisesRegex(SystemExit, "baseline .* increased"):
            self.compare(
                "MODEL_BASELINE = {'file.py': 2}", "MODEL_BASELINE = {'file.py': 1}"
            )

    def test_initial_constants_require_explicit_adoption(self):
        with self.assertRaisesRegex(SystemExit, "first adoption requires"):
            self.compare("ITEM_BASELINE = ['old']", "pass")
        self.compare("ITEM_BASELINE = ['old']", "pass", True)

    def test_unreadable_baseline_fails_without_executing_code(self):
        with self.assertRaisesRegex(
            SystemExit, "Cannot read static baseline .*ITEM_BASELINE"
        ):
            self.compare(
                "ITEM_BASELINE = load_external_allowances()", "ITEM_BASELINE = []", True
            )
        self.compare("ARBITRARY_CONSTANT = load_external_allowances()", "pass")


if __name__ == "__main__":
    unittest.main()
