Updated the runtime environment helper to omit empty and whitespace-only values. Nonblank values retain their exact whitespace, and the allowlist and return shape are unchanged. Only the helper and its Jest test changed.

The new Jest regression covers empty strings, whitespace-only strings, and padded nonblank values. Jest was unavailable in the worktree. Direct Node smoke assertions and `git diff --check` passed.

Initial Git HEAD was `811cce4589105a29af68390257c30a1c9f2a9818`. I read the supplied `AGENTS.md` instructions and the repository’s `app/AGENTS.md`.
