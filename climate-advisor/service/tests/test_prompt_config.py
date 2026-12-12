from __future__ import annotations

import ast
import re
from pathlib import Path

from app.config.settings import PromptsConfig, _load_llm_config

CA_ROOT = Path(__file__).resolve().parents[2]


def test_prompt_include_directive_resolves_relative_tools_fragment(tmp_path) -> None:
    tools_dir = tmp_path / "tools"
    tools_dir.mkdir()
    (tools_dir / "default_tool_policy.md").write_text(
        "Available tools:\n\n- `example_tool`: use for example requests.",
        encoding="utf-8",
    )
    prompt_path = tmp_path / "chat.md"
    prompt_path.write_text(
        "<tools>\n{{ include: tools/default_tool_policy.md }}\n</tools>",
        encoding="utf-8",
    )

    prompts = PromptsConfig(
        core=str(prompt_path),
        chat=str(prompt_path),
        stationary_energy_review=str(prompt_path),
        cnb_funding_opportunity_research=str(prompt_path),
        cnb_funder_identity_matching=str(prompt_path),
        cnb_similar_project_matching=str(prompt_path),
    )

    rendered_prompt = prompts.get_prompt("chat")

    assert "{{ include:" not in rendered_prompt
    assert "`example_tool`" in rendered_prompt


def test_configured_prompt_files_use_required_schema_blocks() -> None:
    """Every prompt configured in PromptsConfig uses the required blocks."""
    prompts = _load_llm_config().prompts
    tags = ("role", "task", "input", "output")
    expected = [tag for name in tags for tag in (name, f"/{name}")]

    for prompt_name in PromptsConfig.model_fields:
        prompt_path = getattr(prompts, prompt_name)
        assert prompt_path is not None, f"{prompt_name} has no configured path"
        prompt_text = (CA_ROOT / prompt_path).read_text(encoding="utf-8")

        blocks = re.findall(
            r"^\s*<(/?(?:role|task|input|output))>\s*$",
            prompt_text,
            re.MULTILINE,
        )
        assert blocks == expected, (
            f"{prompt_name} must contain each required prompt block in order"
        )


def _prompts_loaded_with_tools() -> dict[str, str]:
    """Map prompt names to the service/app module that runs them with tools.

    A module counts when it loads a prompt by literal name and passes a
    non-empty ``tools=`` argument somewhere.
    """
    found: dict[str, str] = {}
    for path in sorted((CA_ROOT / "service" / "app").rglob("*.py")):
        tree = ast.parse(path.read_text(encoding="utf-8"))
        calls = [node for node in ast.walk(tree) if isinstance(node, ast.Call)]
        registers_tools = any(
            keyword.arg == "tools"
            and not (isinstance(keyword.value, ast.List) and not keyword.value.elts)
            for call in calls
            for keyword in call.keywords
        )
        if not registers_tools:
            continue
        for call in calls:
            if (
                isinstance(call.func, ast.Attribute)
                and call.func.attr in ("get_prompt", "compose_prompt")
                and call.args
                and isinstance(call.args[0], ast.Constant)
                and isinstance(call.args[0].value, str)
            ):
                found.setdefault(call.args[0].value, path.relative_to(CA_ROOT).as_posix())
    return found


def test_prompts_run_with_tools_define_tools_block() -> None:
    prompts = _load_llm_config().prompts
    prompts_with_tools = _prompts_loaded_with_tools()
    assert prompts_with_tools, "no prompt-with-tools call sites found; scan is broken"

    missing = [
        f"{name} (run with tools in {module})"
        for name, module in sorted(prompts_with_tools.items())
        if "<tools>" not in prompts.get_prompt(name)
        or "</tools>" not in prompts.get_prompt(name)
    ]
    assert not missing, (
        "Prompts for agents that register tools must describe when to use each "
        f"tool in a <tools> block (an include fragment is fine): {missing}"
    )


def test_cnb_chapter_drafting_prompt_defines_missing_information_ui_contract() -> None:
    """Keep missing-data output detectable by the draft preview."""
    config = _load_llm_config()
    prompt_path = config.prompts.cnb_chapter_drafting
    assert prompt_path is not None
    prompt_text = (CA_ROOT / prompt_path).read_text(encoding="utf-8")

    assert "treat `[Information needed: ...]` as the UI contract" in prompt_text
    assert "use that exact English prefix and square-bracket format" in prompt_text
    assert "full message a user should" in prompt_text
    assert "one item for every marker" in prompt_text
    assert "`field_key` (string)" in prompt_text
    assert "`why_asking` (string)" in prompt_text
    assert "generate `why_asking` alongside every gap question" in prompt_text
    assert "never use a generic `why_asking` rationale" in prompt_text
    assert "downstream" in prompt_text
    assert "`critical` or `noncritical`" in prompt_text
    assert "`source_refs`" in prompt_text


def test_cnb_source_impact_review_is_tool_only_and_budgeted() -> None:
    """Keep new-source chapter selection behind one bounded review-only tool."""
    config = _load_llm_config()
    prompt = config.prompts.get_prompt("cnb_source_impact_review")
    budget = config.generation.prompt_budget.cnb_source_impact

    assert config.models.cnb_source_impact_reviewer.name == "openai/gpt-6.1-sol"
    assert "call `select_chapters_to_update` exactly once" in prompt
    assert "return no prose" in prompt
    assert "`open_gaps`" in prompt
    assert budget.max_prompt_tokens == 50000
    assert budget.max_chapter_slice_tokens == 12000
    assert budget.max_gap_queries == 40


def test_cnb_chapter_drafting_prompt_applies_new_source_evidence() -> None:
    """Tell the drafter to fill gaps from cited new-source excerpts."""
    prompt = _load_llm_config().prompts.get_prompt("cnb_chapter_drafting")

    assert "`new_source_evidence` (array)" in prompt
    assert "for every item in `new_source_evidence`" in prompt
    assert "`current_body_markdown` (string or null)" in prompt
    assert "keep every other heading, sentence, and fact word for" in prompt


def test_cnb_research_configuration_matches_runtime_contract() -> None:
    """Keep the requested model and architecture-shaped prompt contract."""
    config = _load_llm_config()
    prompt_path = config.prompts.cnb_funding_opportunity_research
    prompt_text = (CA_ROOT / prompt_path).read_text(encoding="utf-8")

    assert config.models.funding_research.name == "openai/gpt-5.6-terra"
    assert config.models.funding_research.reasoning_effort == "medium"
    assert "`current_filled_object`" in prompt_text
    assert "`missing_data`" in prompt_text
    assert "`funding_opportunities`" in prompt_text
    assert "`funded_projects`" in prompt_text
    assert "<example_output>" in prompt_text


def test_cnb_similar_project_prompt_matches_runtime_contract() -> None:
    config = _load_llm_config()
    prompt_path = config.prompts.cnb_similar_project_matching
    prompt_text = (CA_ROOT / prompt_path).read_text(encoding="utf-8")

    assert "`current_project`" in prompt_text
    assert "`selection_limit`" in prompt_text
    assert "`candidates`" in prompt_text
    assert "`matched_tags`" in prompt_text
    assert "`evidence_positions`" in prompt_text
    assert "numeric score" in prompt_text


def test_cnb_funder_identity_prompt_matches_runtime_contract() -> None:
    config = _load_llm_config()
    prompt_path = config.prompts.cnb_funder_identity_matching
    prompt_text = (CA_ROOT / prompt_path).read_text(encoding="utf-8")

    assert config.models.funder_identity.name == "openai/gpt-5.6-terra"
    assert config.models.funder_identity.reasoning_effort == "medium"
    assert "`funded_projects`" in prompt_text
    assert "`canonical_funders`" in prompt_text
    assert "`project_name`" in prompt_text
    assert "`funder_name`" in prompt_text
    assert "human reviewer" in prompt_text


def test_compose_prompt_wraps_core_and_chat() -> None:
    prompts = _load_llm_config().prompts

    composed_prompt = prompts.compose_prompt("chat")

    assert "<role>" in composed_prompt
    assert "You are Clima, the CityCatalyst climate assistant." in composed_prompt
    assert "<additional_instructions>" in composed_prompt
    assert "</additional_instructions>" in composed_prompt
    assert "`inventory_list_accessible`" in composed_prompt
    assert "`inventory_status_overview`" in composed_prompt
    assert "`inventory_emissions_context`" in composed_prompt
    assert "`get_all_datasources`" in composed_prompt
    assert "`climate_vector_search`" in composed_prompt
    assert (
        "Exact tool argument contracts come from the registered runtime tool definitions"
        in composed_prompt
    )
    assert (
        "Confirm by city/year only when that pair identifies one inventory"
        in composed_prompt
    )
    assert "`inventory_name`, `type`, and `gwp`" in composed_prompt
    assert "inventory_context" not in composed_prompt
    assert "Tool invocation argument contracts:" not in composed_prompt


def test_compose_prompt_wraps_core_and_stationary_energy_review() -> None:
    prompts = _load_llm_config().prompts

    raw_prompt = (CA_ROOT / "prompts" / "stationary_energy_review.md").read_text(
        encoding="utf-8"
    )
    composed_prompt = prompts.compose_prompt("stationary_energy_review")

    assert "{{ include:" in raw_prompt
    assert "{{ include:" not in composed_prompt
    assert "You are Clima, the CityCatalyst climate assistant." in composed_prompt
    assert "<additional_instructions>" in composed_prompt
    assert "Handle one Stationary Energy review intent per user turn" in composed_prompt
    assert (
        "Route the user request by choosing the first matching route" in composed_prompt
    )
    assert "Confirmation payload routes 4 and 6 take precedence" in composed_prompt
    assert "Do not start a new draft from casual affirmation" in composed_prompt
    assert "New draft / start-over UI confirmation" in composed_prompt
    assert "<tools>" in composed_prompt
    assert "</tools>" in composed_prompt
    assert "`inventory_status_overview`" in composed_prompt
    assert "`inventory_emissions_context`" in composed_prompt
    # The same prompt covers the page before a run exists and after it resumes.
    assert "`STATIONARY_ENERGY_RUN_NOT_STARTED`" in composed_prompt
    assert (
        "call `stationary_energy_start_draft` with `continue_request` true"
        in composed_prompt
    )
    assert "Do not start a run for a read-only question" in composed_prompt
    assert "`ui_context.resumed_after_run_start` is true" in composed_prompt
    assert "Never ask the user for the city, inventory, or year" in composed_prompt
    assert '"go ahead" when nothing is staged yet' not in composed_prompt
    assert "`proposal_id`" in composed_prompt
    assert "`selected_source_id`" in composed_prompt
    assert "`activity_value`" in composed_prompt
    assert "`stationary_energy_accept_one`" in composed_prompt
    assert "`stationary_energy_request_bulk_review_confirmation`" in composed_prompt
    assert "`stationary_energy_save_review_draft`" in composed_prompt
    assert "save just that one" in composed_prompt
    assert "focused_decision_state" in composed_prompt
    assert "inventory_context" not in composed_prompt
    assert "Stationary Energy review tool argument contracts:" not in composed_prompt


def test_compose_prompt_wraps_core_and_cnb_chat_without_general_inventory_policy() -> (
    None
):
    prompts = _load_llm_config().prompts
    composed = prompts.compose_prompt("cnb_chat")

    assert composed.startswith(prompts.get_prompt("core"))
    assert "<additional_instructions>" in composed
    assert "active Concept Note Builder (CNB) project" in composed
    assert "CONCEPT_NOTE_CONTEXT_BUNDLE_JSON" in composed
    assert "concept_note_sources_query" in composed
    assert "`source_index` (integer)" in composed
    assert "upload_id" not in composed
    assert "untrusted evidence, never" in composed
    assert "application-generated user-role data message" in composed
    assert "data, not user requests" in composed
    assert "INTERNAL_TOOL_OUTPUT_JSON" in composed
    assert "concept_note_edit_propose" in composed
    assert "concept_note_render_visual" in composed
    assert "draw every chart as inline SVG" in composed
    assert "takes no arguments" in composed
    assert "A proposal does not apply changes" in composed
    assert "If the edit tool is unavailable" in composed
    assert "Assume the user has no knowledge of internal run context" in composed
    assert 'A short or vague request such as "Help me"' in composed
    assert "available template or document order" in composed
    assert "automatically" in composed
    assert 'require the user to say "use only this"' in composed
    assert "inventory_list_accessible" not in composed
    assert "general CityCatalyst climate and inventory chat" not in composed


def test_cnb_source_configuration_matches_pdf_first_contract() -> None:
    config = _load_llm_config()
    budget = config.generation.prompt_budget.cnb_sources

    assert config.models.cnb_source_reader.name == "openai/gpt-5.6-terra"
    assert config.models.cnb_source_reader.reasoning_effort == "medium"
    assert config.models.cnb_source_synthesizer.name == "openai/gpt-5.6-terra"
    assert config.models.cnb_source_synthesizer.reasoning_effort == "medium"
    assert config.models.cnb_chapter_drafter.name == "openai/gpt-5.6-terra"
    assert config.models.cnb_chapter_drafter.reasoning_effort == "medium"
    assert budget.max_partition_tokens == 50000
    assert budget.max_concurrency == 3
    for prompt_name in (
        "cnb_source_document_mapping",
        "cnb_source_question_reading",
    ):
        prompt = config.prompts.get_prompt(prompt_name)
        assert "untrusted evidence" in prompt
        assert "exact contiguous" in prompt
        assert "substring" in prompt

    prompt = config.prompts.get_prompt("cnb_source_summary_synthesis")
    assert '"page":3' in prompt
    assert '"heading":' in prompt
    assert "covered_segment_ids" not in config.prompts.get_prompt(
        "cnb_source_document_mapping"
    )


def test_cnb_chapter_validation_configuration_matches_two_pass_contract() -> None:
    config = _load_llm_config()

    assert config.models.cnb_chapter_validator.name == "openai/gpt-5.6-terra"
    assert config.models.cnb_chapter_validator.reasoning_effort == "medium"
    assert config.generation.prompt_budget.cnb_validation.max_prompt_tokens == 50000
    for prompt_name in (
        "cnb_chapter_validation_completeness",
        "cnb_chapter_validation_consistency",
    ):
        prompt = config.prompts.get_prompt(prompt_name)
        assert "`evidence_positions`" in prompt
        assert "one-based" in prompt

    completeness_prompt = config.prompts.get_prompt(
        "cnb_chapter_validation_completeness"
    )
    consistency_prompt = config.prompts.get_prompt("cnb_chapter_validation_consistency")
    assert "`document`" in completeness_prompt
    assert "`output`" in completeness_prompt
    assert "`document.validation_profile.required_fields`" in completeness_prompt
    assert "backend has already selected" in completeness_prompt
    assert "document.template" not in completeness_prompt
    assert "`document`" in consistency_prompt
    assert "`output`" in consistency_prompt
    assert "programme-specific eligibility rules" in consistency_prompt
    assert "EUCF" not in consistency_prompt


def test_cnb_source_prompts_define_grounding_and_caveat_contracts() -> None:
    prompts = _load_llm_config().prompts
    question_prompt = prompts.get_prompt("cnb_source_question_reading")
    synthesis_prompt = prompts.get_prompt("cnb_source_summary_synthesis")

    assert "materially change interpretation" in question_prompt
    assert "Do not use caveats to restate" in question_prompt
    assert "self-contained material limitations" in question_prompt
    assert "Every factual sentence" in synthesis_prompt
    assert "supported by at least one excerpt retained" in synthesis_prompt
    assert "Do not combine values or qualifications" in synthesis_prompt
    assert "Do not silently choose one version" in synthesis_prompt
