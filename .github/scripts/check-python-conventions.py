"""Report Ruff violations on changed production lines in the Python services."""

import argparse
import ast
import json
from pathlib import Path
import re
import subprocess
import sys


PACKAGES = [
    "climate-advisor/service/app",
    "hiap/app",
    "hiap-meed/app",
    "hiap-brazilv3/app",
]


def changed_lines(base: str) -> dict[str, set[int]]:
    diff = subprocess.check_output(
        [
            "git",
            "-c",
            "core.quotepath=false",
            "diff",
            "--no-ext-diff",
            "--no-color",
            "--no-renames",
            "--unified=0",
            "--diff-filter=AM",
            base,
            "--",
            *PACKAGES,
        ],
        encoding="utf-8",
    )
    files: dict[str, set[int]] = {}
    current = None
    for line in diff.splitlines():
        if line.startswith("diff --git "):
            current = None
        elif line.startswith("+++ b/"):
            path = line[6:].rstrip("\t")
            current = files.setdefault(path, set()) if path.endswith(".py") else None
        elif current is not None and (
            hunk := re.match(r"^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@", line)
        ):
            start, count = int(hunk[1]), int(hunk[2] or 1)
            current.update(range(start, start + count))
    return files


def check_package(path: Path, changed: set[int]) -> list[str]:
    module = ast.parse(path.read_text(encoding="utf-8-sig"), filename=str(path))
    errors = []
    if path.parts[0] in {"climate-advisor", "hiap-meed"}:
        for statement in module.body:
            if statement.lineno not in changed:
                continue
            if isinstance(statement, ast.Assign):
                targets = statement.targets
            elif isinstance(statement, ast.AnnAssign):
                targets = [statement.target]
            else:
                continue
            if any(
                isinstance(target, ast.Name) and target.id == "__all__"
                for target in targets
            ):
                errors.append(
                    f"{path}:{statement.lineno}: import symbols explicitly in these services"
                )
    for node in ast.walk(module):
        if (
            isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
            and node.lineno in changed
        ):
            if not ast.get_docstring(node):
                errors.append(f"{path}:{node.lineno}: document the function's contract")
    if path.name == "__init__.py" and path.parts[0] != "hiap":
        body = module.body[1:] if ast.get_docstring(module) else module.body
        errors.extend(
            f"{path}:{node.lineno}: keep package initializers free of imports and side effects"
            for node in body
            if node.lineno in changed
        )
    if (
        "scripts" in path.parts
        and path.name != "__init__.py"
        and 1 in changed
        and not ast.get_docstring(module)
    ):
        errors.append(f"{path}:1: document the script entry point")
    if (
        path.parts[0] != "hiap"
        and 1 in changed
        and not (path.parent / "__init__.py").is_file()
    ):
        errors.append(f"{path}:1: add a package initializer in {path.parent}")
    return errors


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", help="Base revision to compare with the current tree")
    args = parser.parse_args()
    changes = changed_lines(args.base)
    if not changes:
        return 0
    check = subprocess.run(
        [
            "ruff",
            "check",
            "--config",
            ".github/ruff-conventions.toml",
            "--output-format=json",
            *changes,
        ],
        capture_output=True,
        text=True,
        encoding="utf-8",
    )
    if check.returncode not in (0, 1):
        sys.stderr.write(check.stderr)
        return check.returncode
    errors = [
        error
        for path, lines in changes.items()
        for error in check_package(Path(path), lines)
    ]
    for finding in json.loads(check.stdout):
        path = Path(finding["filename"]).relative_to(Path.cwd()).as_posix()
        line = finding["location"]["row"]
        if line in changes[path]:
            errors.append(f"{path}:{line}: {finding['code']} {finding['message']}")
    for error in errors:
        print(error)
    return int(bool(errors))


if __name__ == "__main__":
    sys.exit(main())
