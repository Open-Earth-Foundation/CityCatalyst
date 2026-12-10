# Plan Creator Legacy

This README covers only the legacy implementation in `plan_creator_bundle/plan_creator_legacy`, separate from `plan_creator_bundle/plan_creator`. It retains a multi-agent climate action plan workflow. `hiap/app/main.py` still mounts its API under `/plan-creator-legacy`.

## Vector store setup and current limitations

Legacy retrieval tools in `hiap/app/plan_creator_bundle/tools/tools.py` use the Chroma collection `all_docs_db_small_chunks`. The shared loader in `hiap/app/utils/get_vectorstore_local.py` reads it from `hiap/app/runtime_data/vector_stores/all_docs_db_small_chunks`, using `text-embedding-3-large`. A store in the legacy module's own `vector_stores` directory is therefore not the store used by these tools.

The shared downloader is `hiap/app/scripts/download_vectorstore_from_s3.py`. It checks for a local `chroma.sqlite3` and otherwise downloads from `s3://<S3_BUCKET_NAME>/data/vector_stores/<collection_name>/`. S3 access requires bucket configuration and AWS credentials. Its `get_vectorstore` function accepts only `collection_name`.

The legacy `local_call.py` and download diagnostic still import the absent module `plan_creator_bundle.scripts.download_vectorstore_from_s3` and pass a `local_path` argument unsupported by the existing downloader. They need code repairs before they can run; correcting the invocation alone does not resolve this.

The former module-local Python population command no longer exists. The shared script is `hiap/app/scripts/populate_vector_store_small_chunks.sh`. It invokes `create_vectorstore.py` and `add_document_to_vectorstore.py`, configures the collection and document metadata, and expects `hiap/.venv` when run from `hiap/app/scripts`. Review its document list and processing arguments before use. Availability and contents of the historical S3 source-document corpus have not been verified by this audit.

## Legacy local runner

The parser requires `--climate_action_id`, `--locode`, and `--language` (`en`, `es`, or `pt`). After repairing the downloader integration above, the module invocation from `hiap/app` is:

```bash
python -m plan_creator_bundle.plan_creator_legacy.local_call --climate_action_id c40_0028 --locode "br cxl" --language en
```

This describes the argument contract, not a verified successful execution. The runner loads action and city JSON files from the legacy module's `data/input_local_testing/`, using IDs verbatim as filenames, including spaces and case. This example corresponds to `c40_0028.json` and `br cxl.json`. Plan generation uses external model services; follow service setup in `hiap/README.md`, including OpenAI credentials and `OPENAI_MODEL_NAME_PLAN_CREATOR_LEGACY`. Shared tools also read `OPENAI_MODEL_NAME_WEB_SEARCH`.

## Legacy diagnostics

The files in `scripts/testing/` are manual integration diagnostics, not evidence that the legacy flow currently passes:

- `test_async_endpoint.py` targets `http://localhost:8000` and starts, polls and retrieves a legacy plan. Its hard-coded `plan_creator_legacy/data/input/c40_0028.json` fixture path is obsolete. The CLI requires `--language` and optionally accepts `--city`.
- `test_download_vector_store.py` requires `--collection` and optionally accepts `--local_path`, but has the missing downloader import and incompatible call described above.
- `test_vectorstore.py` reads the module-local `vector_stores/all_docs_db_small_chunks` directory, unlike the shared runtime loader. It performs an OpenAI-backed similarity query and needs a populated store and credentials.

Their package prefix from `hiap/app` is `plan_creator_bundle.plan_creator_legacy.scripts.testing`. These are not offline tests; no diagnostic was executed during this documentation audit.
