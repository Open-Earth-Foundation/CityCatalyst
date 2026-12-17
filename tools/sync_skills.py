"""Mirror shared skill folders into Claude Code's project directory.

From the repository root, run python tools/sync_skills.py to copy non-ignored
files from .agents/skills/<name>/ and prune obsolete tracked copies. Use
--check to list differences and exit nonzero without writing. Requires Git.
"""

import argparse
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(".agents/skills")
COPIES = Path(".claude/skills")


def files(folder, *options):
    listing = subprocess.check_output(
        ["git", "ls-files", "-z", "--cached", *options, "--", folder], cwd=ROOT
    )
    return {Path(p).relative_to(folder) for p in listing.decode().split("\0") if p}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check", action="store_true", help="Report drift without writing files"
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()

    # Include new resources but leave ignored logs and caches alone.
    sources = files(SOURCE, "--others", "--exclude-standard")
    tracked = files(COPIES)
    changes = []
    for path in sorted(sources | tracked):
        src, dst = ROOT / SOURCE / path, ROOT / COPIES / path
        if src.resolve() != src or dst.resolve() != dst:
            raise SystemExit(f"Links are not supported: {path}")
        if path in sources and src.is_file():
            entry = Path(path.parts[0]) / "SKILL.md"
            if entry not in sources or not (ROOT / SOURCE / entry).is_file():
                raise SystemExit(f"Missing {SOURCE / entry}")
            if dst.is_file() and src.read_bytes() == dst.read_bytes():
                continue
            if dst.exists() and path not in tracked:
                raise SystemExit(f"Refusing to overwrite an untracked file: {dst}")
            changes.append((src, dst))
        elif path in tracked and dst.is_file():
            if (
                not args.check
                and subprocess.run(
                    ["git", "diff", "--quiet", "HEAD", "--", COPIES / path],
                    cwd=ROOT,
                    check=False,
                ).returncode
            ):
                raise SystemExit(f"Refusing to delete local changes: {dst}")
            changes.append((None, dst))

    for src, dst in changes:
        print(f"{'Update' if src else 'Remove'} {dst.relative_to(ROOT).as_posix()}")
        if args.check:
            continue
        if src:
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(src, dst)
        else:
            dst.unlink()

    if args.check and changes:
        raise SystemExit(
            "Run python tools/sync_skills.py and commit the generated copies."
        )


if __name__ == "__main__":
    main()
