# Kiro steering for CityCatalyst

These files are the intended Kiro counterparts of `.cursor/rules/*.mdc`,
with the same base filenames and Kiro-specific front matter. They are maintained
separately and can drift; do not assume their content or file patterns are
identical. Verify guidance against the current implementation when updating it.
When you change a rule, change it in BOTH places until we pick a single source
of truth.

Front matter conventions used here:
- Always-on rules use `inclusion: always` (the counterpart of `alwaysApply: true`).
- File-scoped rules use `inclusion: fileMatch` and `fileMatchPattern` for their
  paths (the counterpart of Cursor's `globs` with `alwaysApply: false`).
- `cmd-windows.md` is an explicit exception: it uses `inclusion: manual`
  (load it with `#cmd-windows` in chat) since it only applies to Windows CMD
  sessions.

Reference: [Kiro steering documentation](https://kiro.dev/docs/steering/).
