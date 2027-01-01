"""Mirror shared skill folders into Claude Code's project directory.

From the repository root, run python (or python3) tools/sync_skills.py to copy non-ignored
files from .agents/skills/<name>/ and prune obsolete copies. The manifest lists
the skills this script owns: their copies are overwritten, while a personal skill
with the same name stops the sync. Use --check to list differences and exit
nonzero without writing. Requires Git.
"""

import argparse
import os
import shutil
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = Path(".agents/skills")
COPIES = Path(".claude/skills")
MANIFEST = SOURCE / ".sync-manifest.txt"


def files(folder, *options):
    listing = subprocess.check_output(
        ["git", "ls-files", "-z", "--cached", *options, "--", folder], cwd=ROOT
    )
    paths = {Path(p) for p in listing.decode().split("\0") if p}
    return {p.relative_to(folder) for p in paths if os.path.lexists(ROOT / p)}


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check", action="store_true", help="Report drift without writing files"
    )
    return parser.parse_args()


def main() -> None:
    args = parse_args()

    manifest = ROOT / MANIFEST
    # Merge conflict markers are harmless here: both sides' names are still read.
    managed = manifest.read_text().split() if manifest.is_file() else []
    # Include new resources but leave ignored logs and caches alone.
    new = ("--others", "--exclude-standard")
    sources = files(SOURCE, *new) - {MANIFEST.relative_to(SOURCE)}
    tracked = files(COPIES)
    skills = sorted({path.parts[0] for path in sources})
    for skill in skills:
        if Path(skill) / "SKILL.md" not in sources:
            raise SystemExit(f"Missing {(SOURCE / skill / 'SKILL.md').as_posix()}")

    changes = []
    for path in sorted(sources | files(COPIES, *new)):
        src, dst = ROOT / SOURCE / path, ROOT / COPIES / path
        owned = path.parts[0] in managed
        if path not in sources and not owned:
            if path in tracked:
                raise SystemExit(f"Move {dst} to {SOURCE.as_posix()} and sync again")
            continue  # A personal, uncommitted skill.
        if src.resolve() != src or dst.resolve() != dst:
            raise SystemExit(f"Links are not supported: {path}")
        if path in sources:
            if dst.is_file() and src.read_bytes() == dst.read_bytes():
                continue
            if dst.exists() and not owned:
                raise SystemExit(f"Refusing to overwrite an unmanaged skill: {dst}")
            changes.append((src, dst))
        else:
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
            for folder in dst.relative_to(ROOT / COPIES).parents[:-1]:
                if any((ROOT / COPIES / folder).iterdir()):
                    break
                (ROOT / COPIES / folder).rmdir()

    if managed != skills:
        print(f"Update {MANIFEST.as_posix()}")
        if not args.check:
            manifest.write_text("".join(f"{skill}\n" for skill in skills), newline="\n")

    if args.check and (changes or managed != skills):
        raise SystemExit(
            "Run tools/sync_skills.py without --check and commit the generated copies."
        )


if __name__ == "__main__":
    main()
