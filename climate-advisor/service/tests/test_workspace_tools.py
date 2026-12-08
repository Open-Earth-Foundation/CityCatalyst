"""General chat arithmetic and navigation widgets retain typed, replayable results."""

import json

import pytest
from agents.tool_context import ToolContext
from app.tools.workspace_tools import calculate, preview_screen, saved_screen_previews


async def invoke(tool, **arguments):
    context = ToolContext(context=None, tool_name=tool.name, tool_call_id="test", tool_arguments="")
    return json.loads(await tool.on_invoke_tool(context, json.dumps(arguments)))


@pytest.mark.parametrize("expression,result", [
    ("(0.1 + 0.2) * 100", "30.0"), ("-4 / 2", "-2"),
    ("1 / 0", None), ("2 ** 10000", None), ("sqrt(4)", None),
    ("9" * 513, None), ("1e9999", None),
])
async def test_arithmetic(expression, result):
    output = await invoke(calculate, expression=expression)
    if result is None:
        assert "error" in output
    else:
        assert output == {"result": result}


async def test_preview_history_uses_validated_results():
    args = {"city_id": "62d5b22f-276b-46c2-9c52-77eb4959240e", "inventory_id": None,
            "screen": "new_concept_note", "title": "New concept note"}
    widget = await invoke(preview_screen, **args)
    assert widget == {"kind": "screen_preview", **args}
    error = await invoke(preview_screen, **{**args, "city_id": "Los Angeles"})
    assert "error" in error
    saved = saved_screen_previews([{"name": "preview_screen", "result_json": r} for r in (widget, error)])
    assert [p.model_dump(mode="json") for p in saved] == [widget]


def test_screen_observation_only_uses_this_turn_and_precedes_current_question():
    from app.models.requests import MessageCreateRequest
    from app.utils.streaming_context import with_current_screen

    payload = MessageCreateRequest(
        user_id="user", content="Explain this page",
        context={"access_token": "credential", "screen_context": {
            "screen": "inventory", "title": "Los Angeles",
            "visible_text": "123 tonnes", "extra_field": "ignored",
        }},
    )
    current = {"role": "user", "content": payload.content}
    for history in ([], [current]):
        snapshot, question = with_current_screen(history, payload)
        assert question == current
        assert snapshot["role"] == "user"
        assert json.loads(snapshot["content"].split("\n", 1)[1]) == {
            "screen": "inventory", "title": "Los Angeles", "visible_text": "123 tonnes",
        }
    assert with_current_screen([current], payload.model_copy(update={"context": {}})) == [current]
