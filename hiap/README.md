# High Impact Actions Prioritizer (HIAP)

HIAP is a FastAPI service that ranks climate actions for a city and generates implementation plans. The CityCatalyst web app calls it through `HIAP_API_URL`. HIAP reads actions, city context and CCRA data from the CityCatalyst Global API at `CCGLOBAL_API_BASE_URL`.

## Run locally

Python 3.12+ and [uv](https://docs.astral.sh/uv/). From `hiap/`:

```bash
cp .env.example .env
uv sync --dev
```

Every variable is described in `.env.example`. Before starting, check these:

- The router imports read settings at import time, even to open `/docs`. `OPENAI_API_KEY`, `OPENAI_MODEL_NAME_EXPLANATIONS`, `OPENAI_MODEL_NAME_EXPLANATIONS_TRANSLATION`, `OPENAI_MODEL_NAME_PLAN_TRANSLATION`, `LANGCHAIN_PROJECT_NAME_PRIORITIZER` and `LANGCHAIN_PROJECT_NAME_PLAN_TRANSLATION` must be nonempty. `OPENAI_MODEL_NAME_PLAN_CREATOR`, `OPENAI_MODEL_NAME_PLAN_CREATOR_LEGACY` and `OPENAI_MODEL_NAME_WEB_SEARCH` must be present. The example prefills the model names. `EXPLANATIONS_ENABLED=false` does not skip these checks. A placeholder key lets the server start; the LLM endpoints need a real key.
- The example leaves `API_HOST` and `API_PORT` blank. A blank value does not fall back to the default, and an empty `API_PORT` crashes `python main.py`. Set `API_HOST=0.0.0.0` and `API_PORT=8000`, or delete both lines.
- The example sets `EXPLANATIONS_ENABLED=false` (the code default is `true`), so a copied `.env` ranks actions without explanations until you set it to `true`.

`app/` is not a package, so run the server from inside it. Swagger UI is at `http://localhost:8000/docs`.

```bash
cd app
uv run python main.py
```

A local run does not download vector stores, so explanations and plans get no national-strategy context. To fetch them into `app/runtime_data/vector_stores/` (needs AWS credentials and `S3_BUCKET_NAME`), run from `hiap/app`:

```bash
uv run python -m scripts.download_vectorstore_from_s3_bulk
```

## Run with Docker

The image runs `app/run.sh`. It downloads the vector stores from S3 at startup, skipping valid local copies, and exits if the download fails. It needs `S3_BUCKET_NAME` and AWS credentials that boto3 can resolve. Without S3 access, set `HIAP_SKIP_S3_DOWNLOADS=true` (or `1`); the copied example sets it to `false`. The import-time settings above are still required. From `hiap/`:

```bash
docker build -t hiap-app .
docker run -it --rm -p 8000:8000 --env-file .env --env HIAP_SKIP_S3_DOWNLOADS=true hiap-app
```

Without vector stores, ranking, polling and explanation translation work. Explanations are generated with empty national-strategy context. The plan creators (`/plan-creator/v1`, `/plan-creator-legacy`) lose their retriever context, give worse output and may fail.

## Tests

From `hiap/`, as CI runs them:

```bash
uv run pytest -c pytest.ini -m "not external"
```

Without `-m "not external"` the run also includes the live upstream tests marked `external`.

## Operational notes

- Task state lives in per-process memory. A restart loses running and finished tasks. HIAP runs one replica with one uvicorn worker (see the root [`AGENTS.md`](../AGENTS.md)).
- The plan creators, explanations and translations make paid OpenAI calls.
