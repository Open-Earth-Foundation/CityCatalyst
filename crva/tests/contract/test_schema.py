"""Property tests: every operation answers within its OpenAPI schema and never with a 5xx.

The multipart upload is left out here; test_flows.py covers it.
"""

import pytest
import schemathesis
from hypothesis import HealthCheck, assume, settings
from schemathesis.checks import not_a_server_error
from schemathesis.specs.openapi.checks import response_schema_conformance

from app.main import create_app
from tests.contract.conftest import BASE_URL, CONTRACT_HEADERS

if BASE_URL:
    schema = schemathesis.openapi.from_url(
        f"{BASE_URL.rstrip('/')}/openapi.json", headers=CONTRACT_HEADERS
    )
else:
    schema = schemathesis.openapi.from_asgi(
        "/openapi.json", create_app(), headers=CONTRACT_HEADERS
    )
pytestmark = pytest.mark.contract

schema = schema.exclude(method="POST", path="/crva/{crva_id}/documents")

# Fixed paths under /crva/ that match before /crva/{crva_id}. Schemathesis reuses
# path literals as parameter values; a CRVA id (a UUID) is never one of these.
RESERVED_CRVA_IDS = {"taxonomy", "fields"}


@schema.parametrize()
@settings(
    max_examples=25,
    deadline=None,
    suppress_health_check=[HealthCheck.function_scoped_fixture],
)
def test_operation_conforms_to_schema(case):
    assume((case.path_parameters or {}).get("crva_id") not in RESERVED_CRVA_IDS)
    case.call_and_validate(
        headers=CONTRACT_HEADERS,
        checks=[not_a_server_error, response_schema_conformance],
    )
