---
name: prompt-schema-authoring
description: Create or update any LLM-related prompt file in this repository using the required `<role>`, `<task>`, `<input>`, and `<output>` structure, with optional `<tools>` when tool policy is needed, and explicit model-aligned field contracts. Use for prompts stored in markdown, Python prompt templates, YAML/JSON config prompts, and any other runtime prompt definitions for large language models (LLMs).
---

# prompt-schema-authoring

Use this skill to keep prompts explicit, contract-driven, and context-efficient. These are authoring requirements, not a claim that every existing prompt already conforms.

Apply the required blocks to complete prompts. Reusable include fragments (for example `climate-advisor/prompts/tools/*.md`) may contain focused policy or argument-contract text without all four blocks, as specified in `climate-advisor/AGENTS.md`; verify the assembled prompt and its runtime contract.

## Workflow

1. Identify the runtime contract before editing the prompt.

- Open the target prompt and its loader/call site. Prompts can be external files (for example `hiap-meed/app/modules/prioritizer/prompts/` or `climate-advisor/prompts/`) or inline templates (for example `app/src/backend/AIInterpretationService.ts`).
- Find the actual input/output schema from that call site. Examples include `hiap-meed/app/modules/prioritizer/models.py`, service-local Pydantic classes such as `CoBenefitMappingResponse` in `hiap-meed/app/modules/prioritizer/services/co_benefit_mapping.py`, and registered tool definitions such as `climate-advisor/service/app/tools/firecrawl.py`. Do not assume schemas always live in `models.py`.

2. Write prompt sections in this order.

- `<role>`
- `<task>`
- `<input>`
- `<tools>` (optional but preferred when tools are available)
- `<output>`
- Add `<example_output>` whenever possible.

3. Define `<input>` from real runtime payload only.

- List only fields actually passed in code.
- Add type and short purpose for each field.
- Exclude context-junk/internal fields unless the model truly needs them (for example `path`, `chunk_index`, `chunk_count`).

4. Define `<tools>` when tool selection/policy exists.

- Add `<tools>` for tool-capable prompts.
- List each tool and when to use it.
- List when not to use it.
- Keep user-facing formatting rules in `<output>`, not `<tools>`.
- Keep the registered runtime tool schema authoritative. Describe its argument contract in `<output>` without introducing a competing schema; in `<tools>`, focus on usage policy.

5. Define `<output>` from model contract only.

- Identify whether the runtime expects a structured response, a tool call, or conversational text. Do not require a tool call for a structured-response-only runtime.
- For tool calls, follow the registered argument schema exactly; an array-valued field does not make the entire argument payload a JSON list. State when a tool call is required and whether text is allowed.
- For structured responses, return the JSON object or list required by the response schema.
- Enumerate required and optional fields exactly as expected by the model.
- Explain field behavior clearly.
- Exclude internal/auto fields that should not come from the LLM (for example `created_at`).

6. Add one valid `<example_output>` that conforms to the model.

7. Keep contracts aligned end-to-end.

- If you change prompt output fields, update models, coercion/parsing, runtime logic, and tests in the same change.

## Required Prompt Rules

- Keep instructions explicit and operational.
- Keep output contract field-by-field and typed.
- Keep required prompt blocks: `<role>`, `<task>`, `<input>`, `<output>`.
- Add `<tools>` for tool-capable prompts, and use it for tool usage policy.
- Avoid asking for wrappers/status/error fields unless the model requires them.
- Avoid asking for timestamps from the LLM.
- Avoid meta phrasing requirements that conflict with downstream synthesis.

## Prompt Skeleton

```md
<role>
...
</role>

<task>
...
</task>

<input>
Input is a JSON object with:
- `field_name` (type): purpose
</input>

<tools>
Available tools:
- `tool_name`: when to use, when not to use.
</tools>

<output>
Return one JSON object matching `ModelName`, with no extra text:
- `field_name` (string): purpose
</output>

<example_output>
{
"field_name": "..."
}
</example_output>
```

For a tool-call prompt, replace the skeleton’s JSON-response instruction with the actual tool invocation requirement and registered argument contract. Omit `<tools>` when no tools are available. For Python `.format()` templates, escape literal JSON braces as `{{` and `}}` so the rendered example is valid JSON (as in `hiap-meed/app/modules/prioritizer/prompts/co_benefit_mapping.md`).
