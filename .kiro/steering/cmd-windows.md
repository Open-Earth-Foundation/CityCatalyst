---
inclusion: manual
---

<!-- Mirrors .cursor/rules/cmd-windows.mdc — keep both in sync. Description: Use Command Prompt (CMD) only on Windows; no PowerShell or Unix commands -->
# Agent Rules: Windows CMD Only (Command Prompt)

Apply this rule when the target terminal is Windows **Command Prompt (cmd.exe)**. In that context, every command you suggest or execute MUST be valid in **CMD**, not PowerShell. Confirm the target shell from the environment; this repository also uses Bash in Linux CI and WSL. Do not translate commands intended for those environments into CMD.

## 1) Shell and execution

- For CMD sessions, assume commands are pasted into **cmd.exe** in Cursor's integrated terminal.
- Do NOT output PowerShell syntax (no `Get-ChildItem`, no `$env:`, no `Remove-Item`, no `Set-Location`).
- If a tool defaults to PowerShell examples, translate them to CMD.

## 2) Never use Linux/macOS-only commands

Do NOT use: `ls`, `cat`, `grep`, `sed`, `awk`, `find` (unix), `pwd`, `rm -rf`, `cp`, `mv`, `touch`, `export`, `chmod`, `chown`, `./script.sh`, `curl | bash`.

## 3) Use CMD equivalents

- list files: `dir`
- change dir (including a different drive): `cd /d "path"` (relative: `cd .\folder`)
- current dir: `cd`
- show file: `type file.txt`
- search text: `findstr /n /i "pattern" file.txt` (use `/s` to recurse)
- create empty file: `type nul > file.txt`
- append line: `echo text>> file.txt`
- copy: `copy source dest` or `xcopy /e /i source dest` (folders)
- move/rename: `move source dest` or `ren old new`
- delete file: `del /q file.txt`
- delete folder: `rmdir /s /q folder`
- set env var (session): `set "NAME=value"`
- set env var (persistent user): `setx NAME "value"` (applies to new terminals; system scope requires `/M` and appropriate permissions)
- run exe/script in repo: `.\tool.exe` or `.\script.bat`
- call batch file: `call script.bat`

## 4) Paths and quoting

- Use Windows paths with backslashes: `.\path\to\file` or `C:\path\to\file`
- Quote paths with spaces: `"C:\Program Files\..."`
- Prefer filesystem paths relative to the current working directory; use `cd /d` to enter the intended service directory before running its commands.
- Never resolve paths from OS root (e.g. `C:\`).

## 5) Command chaining and flow control (CMD)

- Chain on success: `command1 && command2`
- Chain always: `command1 & command2`
- Multi-line blocks use parentheses:
  - `(command1 && command2 && command3)`
- Use `^` for line continuation when needed.

## 6) Python/venv in CMD (generic templates)

- Create venv:
  - `python -m venv .venv`
- Activate venv:
  - `.\.venv\Scripts\activate.bat`
- Install deps (only in a service with `requirements.txt`, such as `global-api`; follow that service's setup instructions):
  - `python -m pip install -r .\requirements.txt`
- Run tests (where pytest is installed and configured):
  - `python -m pytest`
- Run a module:
  - `python -m package.module`

For the Next.js app, run `cd app` from the repository root, then `npm run api:test-windows` (alias for `npm run jest:windows`) for backend tests. These scripts in `app/package.json` set CMD-compatible environment variables. The default `jest` script uses POSIX environment syntax; a CMD-valid npm invocation does not make every underlying script CMD-compatible.

## 7) Git in CMD

- `git status`
- `git checkout -b feature/my-branch`
- `git add .`
- `git commit -m "message"`

## 8) Output requirements

After running commands, you MUST:

- print the exact CMD command you ran
- paste the relevant terminal output or error
- propose the next CMD-valid step

## 9) If uncertain

If a command might be PowerShell-only, rewrite it into CMD or provide a CMD-safe alternative.
Never default to PowerShell.
