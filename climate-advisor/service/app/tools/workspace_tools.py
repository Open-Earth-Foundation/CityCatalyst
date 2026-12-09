"""Read-only navigation previews and arithmetic for the general CityCatalyst chat."""

import ast
import json
import operator
from decimal import Decimal, DecimalException, Underflow, localcontext

from agents import function_tool
from pydantic import ValidationError

from app.models.responses import ScreenPreview


def saved_screen_previews(invocations: object) -> list[ScreenPreview]:
    """Recover only valid preview results, including from older conversations."""
    previews = []
    for item in invocations if isinstance(invocations, list) else []:
        if isinstance(item, dict) and item.get("name") == "preview_screen":
            try:
                previews.append(ScreenPreview.model_validate(item.get("result_json")))
            except ValidationError:
                continue
    return previews


@function_tool
async def preview_screen(
    screen: str,
    title: str,
    city_id: str | None,
    inventory_id: str | None,
    link_id: str | None = None,
) -> str:
    """Offer an in-app destination preview. Use an available screen key from available_screens or visible_link.

    For visible_link, copy the id from the matching visible_links item into link_id.
    Use its label and scope to identify the destination. For inventory results,
    use inventory_results. inventory_review opens the data-entry confirmation step.
    For city or inventory screens use IDs from the current screen or inventory lookup.
    Pass null for irrelevant IDs. This opens no page and creates no records.
    """
    try:
        return ScreenPreview(
            screen=screen,
            title=title,
            city_id=city_id,
            inventory_id=inventory_id,
            link_id=link_id,
        ).model_dump_json()
    except ValidationError:
        return json.dumps({"error": "Invalid screen, title or identifier."})


_OPERATIONS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
}


def _evaluate(node: ast.expr, expression: str) -> Decimal:
    if isinstance(node, ast.Constant) and type(node.value) in (float, int):
        return Decimal(ast.get_source_segment(expression, node))
    if isinstance(node, ast.UnaryOp) and isinstance(node.op, (ast.UAdd, ast.USub)):
        value = _evaluate(node.operand, expression)
        return -value if isinstance(node.op, ast.USub) else value
    if isinstance(node, ast.BinOp) and type(node.op) in _OPERATIONS:
        return _OPERATIONS[type(node.op)](
            _evaluate(node.left, expression), _evaluate(node.right, expression)
        )
    raise ValueError("Unsupported arithmetic")


@function_tool
async def calculate(expression: str) -> str:
    """Compute arithmetic with decimal numbers, parentheses and +, -, *, /.

    For a percentage, multiply the base by the percentage and divide by 100.
    Use known values and explain their units in the reply.
    """
    if len(expression) > 512:
        return json.dumps({"error": "Expression is too long."})
    try:
        expression = expression.strip()
        tree = ast.parse(expression, mode="eval")
        if sum(1 for _ in ast.walk(tree)) > 128:
            raise ValueError("Too many terms")
        with localcontext() as ctx:
            ctx.Emax, ctx.Emin = 999, -999
            ctx.traps[Underflow] = True
            value = +_evaluate(tree.body, expression)
        return json.dumps({"result": str(value)})
    except (ValueError, SyntaxError, DecimalException, OverflowError):
        return json.dumps({"error": "Invalid expression, division by zero or result out of range."})
