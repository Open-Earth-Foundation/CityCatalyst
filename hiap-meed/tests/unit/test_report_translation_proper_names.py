"""Regression tests for localized proper names in translated reports.

These lock in the tolerant pairing of English and target-language comparable
projects: mismatched lengths, malformed rows and absent canonical inputs must
never make report translation raise.
"""

from __future__ import annotations

import json
from types import SimpleNamespace

import pytest

from app.modules.prioritizer.report_models import ReportChapterDraft, ReportChapterInput
from app.modules.prioritizer.services import report_translation
from app.modules.prioritizer.services.report_translation import translate_output_plan

CHAPTER_KEY = "financing_precedents_pathway"
MISSING = object()

ENGLISH_MARKDOWN = (
    "Comparable projects: Solar Gathering 2.0 in Linares and Clean Air Plan "
    "in Temuco show how the city can finance this action."
)
SPANISH_MARKDOWN = (
    "Proyectos comparables: Solar Gathering 2.0 en Linares y Clean Air Plan "
    "en Temuco muestran cómo la ciudad puede financiar esta acción."
)


def _install_fake_client(
    monkeypatch: pytest.MonkeyPatch, markdown: str
) -> dict[str, object]:
    """Answer every translation call with one Spanish chapter and capture the request."""
    captured: dict[str, object] = {}

    class FakeCompletions:
        """Return a fixed Spanish translation of the single chapter."""

        def create(self, **kwargs: object) -> SimpleNamespace:
            """Capture the request and return the configured chapter."""
            captured.update(kwargs)
            content = json.dumps(
                {
                    "translations": [
                        {
                            "language": "es",
                            "chapters": [
                                {
                                    "key": CHAPTER_KEY,
                                    "markdown": markdown,
                                    "limitations": [],
                                }
                            ],
                        }
                    ]
                }
            )
            return SimpleNamespace(
                choices=[SimpleNamespace(message=SimpleNamespace(content=content))]
            )

    fake_client = SimpleNamespace(chat=SimpleNamespace(completions=FakeCompletions()))
    monkeypatch.setattr(report_translation, "create_openai_client", lambda: fake_client)
    monkeypatch.setattr(report_translation, "get_output_plan_model", lambda: "test-model")
    monkeypatch.setattr(report_translation, "get_output_plan_temperature", lambda: 0.0)
    return captured


def _canonical_chapters(markdown: str = ENGLISH_MARKDOWN) -> list[ReportChapterDraft]:
    """Build the single English chapter that is translated."""
    return [
        ReportChapterDraft(
            key=CHAPTER_KEY,
            title="Financing, precedents and pathway",
            markdown=markdown,
            source_refs=["climate_finance_projects"],
        )
    ]


def _chapter_input(language: str, rows: object = MISSING) -> ReportChapterInput:
    """Build one chapter input whose facts carry `rows` as comparable projects."""
    facts = {} if rows is MISSING else {"comparable_projects": rows}
    return ReportChapterInput(
        key=CHAPTER_KEY,
        title="Financiación" if language == "es" else "Financing",
        language=language,
        facts=facts,
    )


def _translate(
    *, source_rows: object, target_rows: object
) -> tuple[dict[str, list[ReportChapterDraft]], dict[str, object]]:
    """Translate the chapter with the given English and Spanish comparable projects."""
    return translate_output_plan(
        canonical_chapters=_canonical_chapters(),
        target_chapter_inputs={"es": [_chapter_input("es", target_rows)]},
        canonical_chapter_inputs=[_chapter_input("en", source_rows)],
    )


@pytest.mark.parametrize(
    ("source_rows", "target_rows"),
    [
        (
            [
                {"project_name": "Solar Gathering 2.0"},
                {"project_name": "Clean Air Plan"},
            ],
            [{"project_name": "Encuentro Solar 2.0"}],
        ),
        (
            [{"project_name": "Solar Gathering 2.0"}],
            [
                {"project_name": "Encuentro Solar 2.0"},
                {"project_name": "Plan de Aire Limpio"},
            ],
        ),
    ],
    ids=["english_longer", "spanish_longer"],
)
def test_unequal_project_lists_pair_the_overlap_without_raising(
    monkeypatch: pytest.MonkeyPatch, source_rows: object, target_rows: object
) -> None:
    """Project lists of different lengths pair the common prefix and never raise."""
    _install_fake_client(monkeypatch, SPANISH_MARKDOWN)

    translated, llm_io = _translate(source_rows=source_rows, target_rows=target_rows)

    assert llm_io["proper_names_by_language"] == {
        "es": [{"source": "Solar Gathering 2.0", "target": "Encuentro Solar 2.0"}]
    }
    markdown = translated["es"][0].markdown
    assert "Encuentro Solar 2.0 en Linares" in markdown
    assert "Clean Air Plan en Temuco" in markdown


@pytest.mark.parametrize(
    "bad_row",
    ["Solar Gathering 2.0", None, 7, ["Solar Gathering 2.0"]],
    ids=["str", "none", "int", "list"],
)
@pytest.mark.parametrize("bad_side", ["source", "target"])
def test_non_dict_project_rows_are_skipped(
    monkeypatch: pytest.MonkeyPatch, bad_row: object, bad_side: str
) -> None:
    """A non-dict comparable-project row is skipped and later rows still pair."""
    _install_fake_client(monkeypatch, SPANISH_MARKDOWN)
    source_rows: list[object] = [
        {"project_name": "Solar Gathering 2.0"},
        {"project_name": "Clean Air Plan"},
    ]
    target_rows: list[object] = [
        {"project_name": "Encuentro Solar 2.0"},
        {"project_name": "Plan de Aire Limpio"},
    ]
    (source_rows if bad_side == "source" else target_rows)[0] = bad_row

    translated, llm_io = _translate(source_rows=source_rows, target_rows=target_rows)

    assert llm_io["proper_names_by_language"] == {
        "es": [{"source": "Clean Air Plan", "target": "Plan de Aire Limpio"}]
    }
    assert "Plan de Aire Limpio en Temuco" in translated["es"][0].markdown


@pytest.mark.parametrize(
    "bad_rows",
    [MISSING, None, "Solar Gathering 2.0", {"project_name": "Solar Gathering 2.0"}],
    ids=["missing", "none", "str", "dict"],
)
@pytest.mark.parametrize("bad_side", ["source", "target"])
def test_absent_or_non_list_comparable_projects_pair_nothing(
    monkeypatch: pytest.MonkeyPatch, bad_rows: object, bad_side: str
) -> None:
    """Missing, None or non-list comparable_projects yields no pairs and no error."""
    _install_fake_client(monkeypatch, SPANISH_MARKDOWN)
    good_source = [{"project_name": "Solar Gathering 2.0"}]
    good_target = [{"project_name": "Encuentro Solar 2.0"}]

    translated, llm_io = _translate(
        source_rows=bad_rows if bad_side == "source" else good_source,
        target_rows=bad_rows if bad_side == "target" else good_target,
    )

    assert llm_io["proper_names_by_language"] == {}
    assert translated["es"][0].markdown == SPANISH_MARKDOWN


@pytest.mark.parametrize("empty_inputs", [None, []], ids=["none", "empty_list"])
def test_empty_canonical_inputs_behave_like_omitted(
    monkeypatch: pytest.MonkeyPatch, empty_inputs: list[ReportChapterInput] | None
) -> None:
    """Passing canonical_chapter_inputs as None or [] equals omitting the argument."""
    target_inputs = {
        "es": [_chapter_input("es", [{"project_name": "Encuentro Solar 2.0"}])]
    }
    omitted_capture = _install_fake_client(monkeypatch, SPANISH_MARKDOWN)
    omitted_translated, omitted_io = translate_output_plan(
        canonical_chapters=_canonical_chapters(),
        target_chapter_inputs=target_inputs,
    )
    explicit_capture = _install_fake_client(monkeypatch, SPANISH_MARKDOWN)

    explicit_translated, explicit_io = translate_output_plan(
        canonical_chapters=_canonical_chapters(),
        target_chapter_inputs=target_inputs,
        canonical_chapter_inputs=empty_inputs,
    )

    assert explicit_io["proper_names_by_language"] == {}
    assert explicit_io == omitted_io
    assert explicit_translated == omitted_translated
    assert explicit_capture["messages"] == omitted_capture["messages"]


@pytest.mark.xfail(
    strict=True,
    reason=(
        "_apply_proper_names uses plain str.replace, so a target name that contains "
        "its source name is applied again to text the model already localized."
    ),
)
def test_already_localized_name_containing_source_is_not_doubled(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A model answer that already uses the localized name is returned unchanged."""
    localized_markdown = (
        "Proyectos comparables: el Proyecto Inti en Linares muestra cómo la ciudad "
        "puede financiar esta acción con recursos regionales."
    )
    _install_fake_client(monkeypatch, localized_markdown)

    translated, llm_io = translate_output_plan(
        canonical_chapters=_canonical_chapters(
            "Comparable projects: Inti in Linares shows how the city can finance "
            "this action with regional funds."
        ),
        target_chapter_inputs={
            "es": [_chapter_input("es", [{"project_name": "Proyecto Inti"}])]
        },
        canonical_chapter_inputs=[_chapter_input("en", [{"project_name": "Inti"}])],
    )

    assert llm_io["proper_names_by_language"] == {
        "es": [{"source": "Inti", "target": "Proyecto Inti"}]
    }
    assert translated["es"][0].markdown == localized_markdown
