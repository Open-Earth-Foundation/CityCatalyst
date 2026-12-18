"""Every OpenAPI example validates against its own contract model."""

import pytest
from pydantic import BaseModel

from app.contract.assessment import CrvaCreate
from app.contract.coverage import SourceCoverage
from app.contract.documents import Document, UploadAccepted
from app.contract.extraction import ExtractionResult, ExtractionRun
from app.contract.steps import (
    Answer,
    KeyRisk,
    Suggestions,
    TermMapping,
    TermsMapRequest,
)

MODELS = [
    CrvaCreate,
    SourceCoverage,
    Document,
    UploadAccepted,
    ExtractionRun,
    ExtractionResult,
    Suggestions,
    Answer,
    KeyRisk,
    TermMapping,
    TermsMapRequest,
]


@pytest.mark.parametrize("model", MODELS, ids=lambda m: m.__name__)
def test_example_validates_and_round_trips(model: type[BaseModel]) -> None:
    [example] = model.model_json_schema()["examples"]
    parsed = model.model_validate(example)
    assert parsed.model_dump(mode="json", by_alias=True, exclude_unset=True) == example
