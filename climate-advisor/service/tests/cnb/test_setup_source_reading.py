"""Prove that partial evidence retains its original words, page and disposition."""

import asyncio
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import httpx
import pytest
from agents import Runner
from app.config.settings import get_settings
from app.services.cnb.source_analysis import SourceBlock, SourceSegment
from app.services.document_workspace.setup_reading import (
    SourceFindings,
    read_setup_source,
)
from app.services.document_workspace.targeted_search import (
    SourceSearchPlan,
    targeted_passages,
)
from openai import AsyncOpenAI


@pytest.mark.parametrize(
    ("base_url", "model", "explicit", "field_count"),
    [
        ("https://openrouter.ai/api/v1", "openai/gpt-6.2-sol", True, 17),
        ("https://openrouter.ai/api/v1", "openai/gpt-6.2-sol", True, 1),
        ("https://api.openai.com/v1", "gpt-6.2-sol", True, 17),
        ("https://openrouter.ai/api/v1", "other/model", False, 17),
    ],
)
async def test_registered_reader_reuses_source_before_each_independent_question(
    base_url, model, explicit, field_count
):
    settings = get_settings().model_copy(deep=True)
    settings.llm.models.cnb_point_reader.name = model
    points = [{"key": f"point_{i}", "answer_type": "text"} for i in range(field_count)]
    source = SimpleNamespace(
        source=SimpleNamespace(source_label="Register"),
        units=[
            SourceBlock(anchor="section", text='Town "Łódź" appears in the register.')
        ],
    )
    received = []
    pending = False

    async def reply(request):
        nonlocal pending
        assert not pending, (
            "The next question arrived before the previous one completed"
        )
        pending = True
        await asyncio.sleep(0)
        body = json.loads(request.content)
        assert request.url.path.endswith("/responses")
        assert body["model"] == model and body["store"] is False
        (message,) = body["input"]
        assert message["role"] == "user"
        if explicit:
            assert body["prompt_cache_options"] == {"mode": "explicit"}
        else:
            assert "prompt_cache_options" not in body
        if explicit and field_count > 8:
            prefix, question = message["content"]
            assert prefix["prompt_cache_breakpoint"] == {"mode": "explicit"}
            assert "prompt_cache_breakpoint" not in question
            assert "requirements" not in prefix["text"]
            payload = json.loads(prefix["text"] + question["text"])
            cache = (prefix["text"], body["prompt_cache_key"])
        else:
            assert "prompt_cache_key" not in body
            payload = json.loads(message["content"])
            cache = None
        assert payload["sections"][0]["index"] == 0
        assert payload["sections"][0]["text"] == source.units[0].text
        received.append(
            (cache, [r["key"] for r in json.loads(payload["question"])["requirements"]])
        )
        pending = False
        return httpx.Response(
            200,
            json={
                "id": "resp_test",
                "object": "response",
                "created_at": 1,
                "status": "completed",
                "model": model,
                "output": [
                    {
                        "id": "msg_test",
                        "type": "message",
                        "role": "assistant",
                        "status": "completed",
                        "content": [
                            {
                                "type": "output_text",
                                "text": '{"findings":[]}',
                                "annotations": [],
                            }
                        ],
                    }
                ],
            },
        )

    async with AsyncOpenAI(
        api_key="local-test",
        base_url=base_url,
        http_client=httpx.AsyncClient(transport=httpx.MockTransport(reply)),
        max_retries=0,
    ) as client:
        result = await read_setup_source(
            points, source, settings=settings, client=client, runner=Runner
        )
    assert result == {}
    assert len(received) == (field_count + 7) // 8
    assert len({cache for cache, _ in received}) == 1
    assert [k for _, group in received for k in group] == [p["key"] for p in points]


async def test_verified_native_markdown_keeps_the_physical_page_and_excludes_invented_quotes(
    monkeypatch,
):
    results = SourceFindings(
        findings=[
            {
                "key": "people",
                "support": "partial",
                "applies_to": "applicant",
                "section": 0,
                "value": "Historical population only.",
                "quote": "46 291 mieszkańców",
            },
            {
                "key": "people",
                "support": "full",
                "applies_to": "applicant",
                "section": 0,
                "value": 46291,
                "quote": "Krosno miało 46 291 mieszkańców obecnie.",
            },
            {
                "key": "people",
                "support": "full",
                "applies_to": "applicant",
                "section": 3,
                "value": 46291,
                "quote": "46 291 mieszkańców",
            },
            {
                "key": "people",
                "support": "full",
                "applies_to": "other_or_unknown",
                "section": 0,
                "value": 46291,
                "quote": "46 291 mieszkańców",
            },
        ]
    )
    run = AsyncMock(side_effect=[results])
    monkeypatch.setattr("app.services.document_workspace.setup_reading.run_agent", run)
    source = SimpleNamespace(
        source=SimpleNamespace(source_label="Development plan"),
        units=[
            SourceBlock(
                anchor="page-1/page-7/block-abc",
                text="Miasto miało 46   291\nmieszkańców w 2019 r.",
            )
        ],
    )
    values = await read_setup_source(
        [
            {
                "key": "people",
                "answer_type": "text",
                "label": "Population",
                "description": "Resident population",
            }
        ],
        source,
        scope={"municipality": {"name": "Krosno"}},
        settings=get_settings(),
        client=None,
        runner=None,
    )
    assert list(values["people"]) == [("partial", "Historical population only.")]
    (citation,) = values["people"][("partial", "Historical population only.")]
    assert (
        citation["page_number"] == 7
        and citation["source_anchor"] == "page-1/page-7/block-abc"
    )
    assert citation["quote"] == "46   291\nmieszkańców"
    assert '"index": 0' in run.await_args_list[0].kwargs["input_text"]
    assert "Krosno" in run.await_args.kwargs["input_text"]


@pytest.mark.parametrize(
    ("answer_type", "full_value", "extra"),
    [
        ("number", 8600000, {"unit": "EUR"}),
        ("choice", "Confirmed", {"choices": ["Confirmed", "Not confirmed"]}),
        ("date", "2024-03-01", {}),
    ],
)
async def test_typed_fields_report_a_stated_value_and_never_related_prose(
    monkeypatch, answer_type, full_value, extra
):
    """A component, a department or a precedent is not a number, a choice or a date."""

    def finding(key, support, value):
        return {
            "key": key,
            "support": support,
            "applies_to": "applicant",
            "section": 0,
            "value": value,
            "quote": "Modernizacja oświetlenia 8,60 mln",
        }

    results = SourceFindings(
        findings=[
            finding("typed", "partial", "One measure costs 8.60 million, not the total."),
            finding("typed_stated", "partial", "A related figure for another scope."),
            finding("typed_stated", "full", full_value),
            finding("breakdown", "partial", "Street lighting costs 8.60 million."),
        ]
    )
    monkeypatch.setattr(
        "app.services.document_workspace.setup_reading.run_agent",
        AsyncMock(side_effect=[results]),
    )
    source = SimpleNamespace(
        source=SimpleNamespace(source_label="Low-emission plan"),
        units=[SourceBlock(anchor="page-4", text="Modernizacja oświetlenia 8,60 mln")],
    )
    values = await read_setup_source(
        [
            {"key": "typed", "answer_type": answer_type, **extra},
            {"key": "typed_stated", "answer_type": answer_type, **extra},
            {"key": "breakdown", "answer_type": "text"},
        ],
        source,
        settings=get_settings(),
        client=None,
        runner=None,
    )
    assert "typed" not in values
    assert list(values["typed_stated"]) == [("full", full_value)]
    assert list(values["breakdown"]) == [
        ("partial", "Street lighting costs 8.60 million.")
    ]


async def test_normal_reader_keeps_profile_metadata_for_complete_local_name_repeats(
    monkeypatch,
):
    line = "Podmiot realizujący działanie: Gmina Miasto Brzozów"
    results = SourceFindings(
        findings=[
            {
                "key": "authority",
                "support": "full",
                "applies_to": "applicant",
                "section": 0,
                "value": "Gmina Miasto Brzozów",
                "quote": line,
            }
        ]
    )
    invoke = AsyncMock(side_effect=[results])
    monkeypatch.setattr(
        "app.services.document_workspace.setup_reading.run_agent", invoke
    )
    source = SimpleNamespace(
        source=SimpleNamespace(source_label="Official plan"),
        units=[
            SourceBlock(
                "page-1/page-4/block-a",
                f"Official register\n{line}\n{line}\nNext records.",
            ),
            SourceBlock(
                "page-1/page-6/block-b", f"Official register\n{line}\nNext records."
            ),
        ],
    )
    found = await read_setup_source(
        [
            {
                "key": "authority",
                "kind": "fact",
                "answer_type": "text",
                "city_field": "city.name",
                "label": "Municipality",
                "description": "Official local authority name",
            }
        ],
        source,
        scope={"municipality": {"name": "Brzozów"}},
        settings=get_settings(),
        client=None,
        runner=None,
    )
    citations = found["authority"][("full", "Gmina Miasto Brzozów")]
    assert [c["page_number"] for c in citations] == [4, 6]
    assert not citations[0].get("repeated_from_anchor")
    assert citations[1]["repeated_from_anchor"] == "page-1/page-4/block-a"
    invoke.assert_awaited_once()


def test_bilingual_terms_retrieve_the_original_table_from_a_long_polish_source():
    segments = [
        SourceSegment(str(i), i, "Spis zadań i opis budżetu.") for i in range(1, 30)
    ]
    segments[24] = SourceSegment(
        "data", 25, "Właścicielem nieruchomości jest samorząd miasta."
    )
    reqs = [{"key": "ownership"}]
    plan = SourceSearchPlan(
        queries=[{"key": "ownership", "terms": ["właściciel nieruchomości"]}]
    )
    batches = targeted_passages([segments[:10], segments[10:]], reqs, plan)
    assert batches[0][0] == reqs
    assert segments[24] in batches[0][1]
    assert len(batches[0][1]) <= 2
