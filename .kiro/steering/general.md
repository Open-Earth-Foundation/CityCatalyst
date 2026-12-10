---
inclusion: always
---

<!-- Mirrors .cursor/rules/general.mdc — keep both in sync. Description: General coding standards – simple, maintainable code; no over-engineering -->
# General Rules

- Keep the code simple to understand and easy to maintain.
- Do not overengineer the solution.
- Do not use lots of abstraction unless it is really necessary.
- Always provide enough comments to explain the code (especially doc-strings and README.md).
- In non-trivial functions, add short comments for logical blocks/steps when it improves readability, using the language’s syntax (`//` in TypeScript/JavaScript, `#` in Python).
- Prefer intent/why comments over obvious line-by-line descriptions.
- Do not integrate needless backwards compatibility logic.
