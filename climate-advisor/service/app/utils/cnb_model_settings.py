"""Shared opt-in settings for provider-visible Concept Note summaries."""

import hashlib
import re
from typing import cast

from agents import ModelSettings, TResponseInputItem
from openai.types.shared import ReasoningEffort


def cnb_model_settings(
    effort: ReasoningEffort | None,
    *,
    responses: bool = True,
    temperature: float | None = None,
) -> ModelSettings:
    """Request detailed summaries using the selected API's parameter format."""
    reasoning = {"effort": effort, "summary": "detailed"}
    return ModelSettings(
        temperature=temperature,
        include_usage=True,
        reasoning=reasoning if responses else {"effort": effort},
        store=False if responses else None,
        extra_body=None
        if responses
        else {
            "reasoning": {**reasoning, "exclude": False},
        },
    )


def source_cache_input(
    text: str,
    model: str,
    prefix_length: int | None,
    settings: ModelSettings,
) -> str | list[TResponseInputItem]:
    """Use explicit source breakpoints on supported OpenAI and OpenRouter Responses models."""
    if prefix_length is None:
        return text
    version = re.match(r"^(?:openai/)?gpt-(\d+)(?:\.(\d+))?(?:-|$)", model)
    if not version or (int(version[1]), int(version[2] or 0)) < (5, 6):
        return text

    # Explicit mode with no marked block avoids a paid write on one-off reads.
    options: dict[str, object] = {
        **(settings.extra_body or {}),
        "prompt_cache_options": {"mode": "explicit"},
    }
    settings.extra_body = options
    if not prefix_length:
        return text

    prefix = text[:prefix_length]
    options["prompt_cache_key"] = hashlib.sha256(prefix.encode()).hexdigest()
    # The installed SDK forwards this provider extension but its TypedDict predates it.
    return cast(
        list[TResponseInputItem],
        [
            {
                "role": "user",
                "content": [
                    {
                        "type": "input_text",
                        "text": prefix,
                        "prompt_cache_breakpoint": {"mode": "explicit"},
                    },
                    {"type": "input_text", "text": text[prefix_length:]},
                ],
            }
        ],
    )
