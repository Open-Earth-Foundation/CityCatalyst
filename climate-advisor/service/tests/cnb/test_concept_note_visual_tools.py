"""Verify the CNB render-visual tool's validation and result envelope."""

import json

import pytest
from agents.tool import ToolContext
from app.tools.concept_note_visual_tools import concept_note_render_visual
from app.utils.concept_note_context import rendered_visuals

HTML = "<!doctype html><html><body><table><tr><td>1</td></tr></table></body></html>"


async def invoke(title: str, html: str) -> dict:
    arguments = json.dumps({"title": title, "html": html})
    context = ToolContext(
        context=None,
        tool_call_id="visual-1",
        tool_name=concept_note_render_visual.name,
        tool_arguments=arguments,
    )
    return json.loads(
        await concept_note_render_visual.on_invoke_tool(context, arguments)
    )


async def test_render_visual_returns_title_and_size_without_html() -> None:
    result = await invoke("Emissions by sector", HTML)

    assert result == {
        "action": "concept_note.visual.render",
        "success": True,
        "data": {"title": "Emissions by sector", "html_chars": len(HTML)},
        "error_code": None,
    }


async def test_render_visual_trims_title() -> None:
    result = await invoke("  Theory of change \n", HTML)

    assert result["success"] is True
    assert result["data"]["title"] == "Theory of change"


@pytest.mark.parametrize(
    ("title", "html"),
    [("", HTML), ("   ", HTML), ("x" * 201, HTML), ("Chart", "  ")],
)
async def test_render_visual_rejects_invalid_input(title: str, html: str) -> None:
    result = await invoke(title, html)

    assert result["success"] is False
    assert result["data"] is None
    assert result["error_code"] == "visual_invalid_input"


async def test_render_visual_rejects_oversize_html() -> None:
    html = "x" * 200_001

    result = await invoke("Chart", html)

    assert result["success"] is False
    assert result["error_code"] == "visual_html_too_large"
    assert result["data"] == {"html_chars": 200_001, "max_html_chars": 200_000}
    assert (await invoke("Chart", "x" * 200_000))["success"] is True


async def test_numeric_chart_keeps_one_series_for_both_live_and_history() -> None:
    chart = {
        "unit": "tCO2e",
        "source": "Sample",
        "values": [{"label": str(n), "value": n} for n in [-3, 0, 4]],
    }
    arguments = {"title": "Net emissions", "html": None, "chart": chart}
    payload = json.dumps(arguments)
    context = ToolContext(
        context=None, tool_call_id="chart",
        tool_name=concept_note_render_visual.name, tool_arguments=payload,
    )
    result = json.loads(await concept_note_render_visual.on_invoke_tool(context, payload))
    assert result["success"] is True
    assert result["data"] == {"title": "Net emissions", "chart": chart}
    invocation = {
        "name": concept_note_render_visual.name,
        "arguments": arguments,
        "result_json": result,
    }
    assert rendered_visuals([invocation]) == [result["data"]]
