# climate-advisor: domain notes

Only what the code and the checks do not say.

## Ownership

- CityCatalyst (Core) owns product data, permissions, user-facing copy and every committed write. Climate Advisor owns threads, pre-commit draft state (`CA_DATABASE_URL`) and the CNB workspace and funding reference corpus (`CNB_DATABASE_URL`, with its own Alembic chain). The databases are joined by id only.
- Climate Advisor never writes a CityCatalyst inventory from chat. It stages and explains drafts; CityCatalyst confirms and commits.
- Write routes authenticate the bearer at Core and bind ownership and token refresh to the subject Core returns, never to request JSON. A 401 or 403 after a preflight renewal fails closed without replay. A renewed bearer is persisted only after a turn completes normally. Catalog discovery results are never cached as grants.
- Tools return `message_key` and `message_params`, never display strings.
- Climate Advisor only chooses among the source candidates CityCatalyst supplies; it keeps no allow-list of its own.

## Concept Note Builder

- Never fabricate budgets, partners, commitments, eligibility rules or award facts. Every factual claim needs a source, CityCatalyst context or user confirmation. User-authored text outranks model text. OCR output is evidence, not truth.
- In edits, a failed source lookup or another chapter's text is not evidence. A user-supplied fact authorizes an edit but is not independent verification. A clicked suggestion authorizes only what its card asked.
- Chapter validation reasons over explicit input claims only: no programme-name or keyword rules.
- New funders, regions and templates arrive as data and configuration, not workflow rewrites. Funding programmes and awarded examples stay separate. Similar-project matching stays an LLM choice with rationale, without numeric scores, until thresholds are approved.
- City data coverage is uneven: never assume a city has a complete inventory or risk data. A missing optional source never blocks a run.
- Reasoning shown to users is the provider's own summary: streamed separately, never persisted or synthesized.
- Inject the current run state into each turn instead of exposing a status tool.

## Prompts, models, benchmarks

- Prompt text lives in `prompts/*.md`, referenced from `llm_config.yaml`. `prompts/tools/*.md` are runtime model instructions, not developer guidance. A change to a prompt's output shape ships with its parser, model and tests.
- Live benchmark runs spend provider credit. Propose one after a prompt, model or extraction change; run it only when the user approves. Draft benchmark numbers and unreviewed fixtures are never presented as approved results, and held-out cases are never used for tuning.
- Benchmark Python checks exact contracts only (citations, ownership, parity); semantic support is the judge's call.
- MLflow run names are fixed constants; durable ids go in tags.
