---
name: refine-ticket
description: Enrich an existing ticket with detailed technical breakdown, sub-tasks, code references, and estimation guidance. Use when an engineer asks to refine a ticket, break down a story, add technical details, estimate a task, or decompose work into sub-tasks.
---

# Refine Ticket

Take an existing ticket (pasted markdown or description) and enrich it with engineering-specific details: sub-task breakdown, precise code references, implementation approach, and estimation rationale.

For ticket taxonomy and estimation conventions, see [../create-ticket/reference.md](../create-ticket/reference.md).

## Workflow

### Step 1: Parse the Ticket

Read the provided ticket content and extract:
- Type (Story / Task / Bug / Spike)
- Summary and acceptance criteria
- Any existing code references or technical notes

If the ticket is just a title or brief description, treat it as needing full technical enrichment.

### Step 2: Codebase Analysis

Search the repository to build a technical picture:

1. **Identify affected layers** — For each acceptance criterion, determine which layers are touched:
   - Database (models, migrations)
   - Backend API (routes, services, validation)
   - Frontend data (RTK Query endpoints, Redux slices)
   - Frontend UI (components, pages, hooks)
   - External services (global-api, hiap, climate-advisor)

2. **Find implementation anchor points** — Locate the specific files where changes will be made:
   - Use file search (for example, `rg --files`) to find relevant models: `app/src/models/<Entity>.ts`
   - Use content search (for example, `rg`) to find related API routes: pattern in `app/src/app/api/v1/`
   - Use content search (for example, `rg`) to find related components: pattern in `app/src/components/`
   - Use content search (for example, `rg`) for RTK Query endpoints: pattern in `app/src/services/api.ts`

3. **Identify reusable patterns** — Find existing code that solves similar problems:
   - Similar API handlers with the same auth/validation pattern
   - Components with comparable UI requirements
   - Existing hooks or utilities that can be extended

### Step 3: Break into Sub-tasks

Decompose the ticket into implementation sub-tasks. Follow this layer order to avoid dependency issues:

```
1. [DB]       Migration / model changes
2. [API]      Validation schemas + route handlers
3. [Service]  Backend business logic (if complex)
4. [RTK]      RTK Query endpoints (query + mutation)
5. [UI]       Components + pages
6. [i18n]     Translation keys
7. [Test]     Unit/integration/E2E tests
8. [Docs]     API docs, README updates
```

Each sub-task should be:
- Independently reviewable (could be its own PR)
- Left unpointed as a sub-task; the parent Story/Task carries the estimate (separately scoped Story/Task tickets may carry their own estimates)
- Linked to specific files

### Step 4: Estimate

Provide estimation rationale using the Fibonacci policy in the ticket reference. Confirm the target team's estimation settings before applying it. Points express effort, complexity, and uncertainty, not calendar time:

| Points | Guideline |
|--------|-----------|
| 1 | Small, well-understood change with trivial logic |
| 2 | Straightforward change following an established pattern |
| 3 | Multiple files with some implementation decisions |
| 5 | Cross-layer work requiring new patterns |
| 8 | Significant feature, multiple PRs likely |
| 13 | Large scope, architectural decisions, should consider splitting |

Factors to weigh:
- Number of layers touched
- Novelty (new pattern vs following existing convention)
- Uncertainty (clear requirements vs ambiguous)
- Testing complexity
- Review/iteration cycles expected

### Step 5: Generate Enriched Output

Append or replace the technical sections of the ticket. The paths and symbols below are illustrative placeholders, not assertions that those files exist. Replace them with verified paths (or explicitly label proposed new files):

```markdown
### Technical Breakdown

**Implementation approach:**
Brief description of the recommended approach, referencing existing patterns.

**Affected files (by layer):**

| Layer | File | Change |
|-------|------|--------|
| DB | `app/migrations/YYYYMMDD-<name>.cjs` | New migration |
| Model | `app/src/models/<Entity>.ts` | New/modified model |
| Validation | `app/src/util/validation.ts` | New Zod schema |
| API | `app/src/app/api/v1/<route>/route.ts` | New handler |
| RTK | `app/src/services/api.ts` | New query/mutation |
| Component | `app/src/components/<Feature>/<name>.tsx` | New component |
| Page | `app/src/app/[lng]/<route>/page.tsx` | Wire component |
| i18n | `app/src/i18n/locales/en/<ns>.json` | New keys |
| Test | `app/tests/api/<feature>.jest.ts` | API tests |

**Reusable code:**
- `app/src/backend/SomeService.ts` — similar pattern for X
- `app/src/components/Existing/thing.tsx` — reuse for Y
- `app/src/hooks/useSomething.ts` — extend for Z

### Sub-tasks

- [ ] **[DB]** Create migration for <entity> table
- [ ] **[API]** Add validation schema and route handler
- [ ] **[RTK]** Add query and mutation endpoints
- [ ] **[UI]** Build <component> with form/list
- [ ] **[i18n]** Add translation keys
- [ ] **[Test]** Write API and component tests

### Estimation

| Item | Points | Rationale |
|------|--------|-----------|
| Total | X | Summary of complexity factors |

### Risks & Dependencies

- Risk: <describe any uncertainty>
- Dependency: <blocked by ticket X or external decision>
- Note: <anything the PM should know>
```

## Conventions

- Always verify file paths by searching the codebase — never invent paths.
- Reference the [full-feature skill](../full-feature/SKILL.md) layer order for consistency.
- Sub-tasks should map to potential PRs (reviewable independently).
- If total estimate exceeds 13 points, recommend splitting into multiple tickets.
- For Spikes: instead of sub-tasks, output investigation steps, expected deliverables (decision doc, PoC, etc.), and a timebox; do not assign story points.
- For Bugs: include a "Root Cause" section describing where the defect likely lives based on code analysis.
