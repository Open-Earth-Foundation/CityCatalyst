# CityCatalyst

## Shared skills

Edit `.agents/skills/<name>/`, including its `SKILL.md`, scripts and references. Cursor, Codex and [Kiro CLI 3.7.1+](https://kiro.dev/docs/skills/#skill-scope) read this directory directly. Claude Code uses the committed copies in `.claude/skills/`. A normal clone needs no setup.

After adding, changing, renaming or deleting a skill, run `python tools/sync_skills.py` from the repository root (`python3` where `python` is not installed). Commit both directories together, including `.agents/skills/.sync-manifest.txt`, which lists the skills the script manages. If that file has a merge conflict, run the script again to resolve it. Do not edit the copies in `.claude/skills/`: the next sync overwrites them. Run the script with `--check` to check for drift without writing files, as CI does. It does not check references, so after a rename or deletion also search the repository for the old name.
