# Testing Documentation

This directory contains the test suite for the HIAP (High Impact Actions Prioritizer) application.

## Setup

### Install Dependencies

```bash
# From the `hiap/` directory, install dependencies (includes the `dev` group by default)
uv sync --frozen

# Run the CI selection (excludes live upstream checks)
uv run pytest -c pytest.ini -m "not external"
```

## Test Structure

```
tests/
├── conftest.py          # Shared fixtures and configuration
├── unit/                # Unit tests for individual functions
│   ├── test_global_api_services.py
│   ├── test_vectorstore_cache.py
│   └── ...              # Model config, explanations, translations, plan tools
├── integration/         # Integration tests for API endpoints
│   ├── test_api_health.py
│   ├── test_global_api_live.py
│   ├── test_plan_creator_api.py
│   └── test_prioritizer_api.py
└── README.md           # This file
```

## Test Categories

Tests are organized using pytest markers:

- `@pytest.mark.unit` - Fast unit tests for individual functions
- `@pytest.mark.integration` - Integration tests for API endpoints
- `@pytest.mark.external` - Tests requiring external services

Markers label tests; they do not exclude them automatically. Plain `pytest` includes live upstream checks in `integration/test_global_api_live.py`. Use `-m "not external"` for the selection used by the HIAP test/develop/tag workflows. API endpoint integration tests use an in-process FastAPI client; the external Global API tests call upstream services directly.

## Running Tests

### Basic Commands

Run these commands from `hiap/` after syncing dependencies:

```bash
# Run all tests
uv run pytest

# Run with verbose output
uv run pytest -v

# Run only unit tests
uv run pytest -m unit

# Run only integration tests
uv run pytest -m integration

# Run CI-equivalent local selection
uv run pytest -m "not external"

# Run only live upstream contract checks
uv run pytest -m external
```

There is no HIAP Makefile; use the commands above directly.

## Optional Coverage Reports

`pytest-cov` is not included in the declared dependencies. To generate coverage with a temporary additional dependency:

```bash
uv run --with pytest-cov pytest -c pytest.ini -m "not external" --cov=app --cov-report=html
```

Open `hiap/htmlcov/index.html` in a browser after the run.

## Test Examples

### Unit Test Example

Tests individual functions in isolation with mocked dependencies:

```python
def test_city_context_fixture(sample_city_context):
    assert sample_city_context["locode"] == "BR RIO"
    assert sample_city_context["biome"] == "Atlantic Forest"
```

### Integration Test Example

Tests API endpoints with FastAPI test client:

```python
def test_root_endpoint(client):
    response = client.get("/")
    assert response.status_code == 200
    assert response.json()["status"] == "healthy"
```

### Mocked Service Test Example

Tests external API calls with mocked responses:

```python
from unittest.mock import Mock, patch
from services.get_actions import get_actions

@patch('services.get_actions.requests.Session')
def test_get_actions_success(mock_session):
    # Setup mock
    mock_response = Mock()
    mock_response.json.return_value = [{"ActionID": "TEST001"}]
    mock_session.return_value.get.return_value = mock_response

    # Test
    result = get_actions()
    assert len(result) == 1
```

## Writing New Tests

### Guidelines

1. **Use descriptive test names** that explain what is being tested
2. **Follow the AAA pattern**: Arrange, Act, Assert
3. **Use fixtures** for common test data (defined in `conftest.py`)
4. **Mock external dependencies** to make default CI tests fast and reliable
5. **Test both success and failure cases**
6. **Mark tests appropriately** with pytest markers
7. **Mark live upstream checks as `external`** so the CI selection can exclude them

### Common Fixtures Available

- `client` - FastAPI test client
- `sample_city_context` - Sample city context data
- `sample_climate_actions` - List of mitigation and adaptation action data
- `sample_climate_action` - Intended single-action fixture; currently calls another fixture directly and requires a code fix before use
- `sample_city_data_request` - Complete city data request for APIs

### Adding New Fixtures

Add new fixtures to `conftest.py`:

```python
@pytest.fixture
def my_fixture():
    return {"key": "value"}
```

## Configuration

Test configuration is in `pytest.ini`:

- Marker definitions (including `external` for selecting or excluding live API checks)
- Test discovery patterns
- Output formatting

## Troubleshooting

### Import Errors

If you see import errors, run from `hiap/` with `uv run pytest -c pytest.ini`. `tests/conftest.py` inserts both `hiap/` and `hiap/app/` into `sys.path` before importing `main`.

### Async Tests

The current API tests use synchronous `TestClient` calls. `pytest-asyncio` and the `asyncio` marker are not configured in this project; the strict marker setting rejects an unregistered `@pytest.mark.asyncio`. Add and configure an async test runner before introducing async test functions.

### Environment Variables

`tests/conftest.py` supplies dummy OpenAI/model and LangChain project values when they are missing, then imports `main`, which calls `load_dotenv()`. Existing environment values are retained; mocked calls do not require a real API key. Live Global API checks use `CCGLOBAL_API_BASE_URL` (default `https://ccglobal.openearth.dev`). For test-specific variables, use:

```python
@pytest.fixture
def mock_env(monkeypatch):
    monkeypatch.setenv("TEST_VAR", "test_value")
```
