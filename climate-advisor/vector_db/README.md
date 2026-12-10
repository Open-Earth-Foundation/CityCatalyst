# Climate Advisor Vector Database

This directory contains PDF ingestion utilities for Climate Advisor's PostgreSQL/pgvector knowledge base. The upload script extracts PDF text, splits it into chunks, generates OpenAI embeddings, and stores each chunk with its metadata in `document_embeddings`.

## Layout and active model

- `upload_to_db.py`: CLI for processing a directory of PDFs and storing embeddings.
- `services/embedding_service.py`: OpenAI client, embedding results, batching, and error handling.
- `utils/text_processing.py`: PyPDF2 extraction, LangChain-backed `TextSplitter`, and `DocumentProcessor`. The local recursive splitter is retained for benchmark comparison.
- `embedding_config.yml` and `config_loader.py`: Chunking, batching, and token-warning configuration.
- `vector_init.py`: Extension initialization and development `create_all()` helpers. Use Alembic for schema management.
- `models/document.py`: An alternative model definition; the upload script and runtime search use `service/app/models/db/document_embedding.py` instead.

There are no separate active `Document` or `DocumentChunk` models in this ingestion flow. Each `DocumentEmbedding` row contains the vector, model name, filename, optional file path, file type, chunk content, chunk index, and chunk size. Uploading the same PDFs again appends rows; the uploader does not deduplicate or replace prior uploads. It skips chunks whose embedding failed, so a successful document commit does not guarantee every chunk was stored.

## Local setup

Run the following commands from `climate-advisor/`. See the main [README](../README.md) for complete service setup.

```bash
uv sync --locked
cp .env.example .env
```

Set `OPENAI_API_KEY` and a database URL reachable from the process running the uploader. For the host-side uploader and the repository's Compose database:

```dotenv
CA_DATABASE_URL=postgresql://climateadvisor:climateadvisor@localhost:5433/climateadvisor
OPENAI_API_KEY=your-openai-api-key
```

The uploader explicitly loads `climate-advisor/.env`. The Compose service uses `postgres:5432` inside its network; host processes use the published port `5433`.

```bash
docker compose up -d postgres
uv run --directory service python -m alembic upgrade head
uv run --directory service python -m alembic heads
uv run --directory service python -m alembic current
```

`docker-compose.yml` uses `pgvector/pgvector:pg15` and names the database container `climate-advisor-db`; installing packages inside this container is unnecessary. The migration runs `CREATE EXTENSION IF NOT EXISTS vector`, so its database role needs permission to create the extension. For other database providers, arrange extension availability and privileges with the database administrator.

Verify the extension and table interactively:

```bash
docker compose exec postgres psql -U climateadvisor -d climateadvisor
```

```sql
\dx vector
\d document_embeddings
SELECT '[1,2,3]'::vector <=> '[1,2,4]'::vector AS distance;
```

## Migrations

Migrations live in `service/migrations/versions/`:

- `20250118_120000_initial_schema.py` creates the pgvector extension and initial `document_embeddings` table, alongside service tables.
- `20251003_003723_add_document_content_fields.py` adds filename, file path/type, chunk content/index/size, and metadata indexes.
- Later revisions also manage other service tables. Use `alembic heads` to identify the current repository head; `20250126_120000` is not a revision in this migration tree.

The active model declares `embedding_vector` as `Vector(None)` and the migration creates it as `VECTOR NOT NULL`: dimensions are not fixed in the schema. Migrations create metadata indexes but no approximate vector-similarity index.

Use the main service migration workflow rather than stamping an obsolete revision or clearing `alembic_version`. Dropping only the embedding table and resetting version tracking cannot safely reset a database whose other service tables remain. Migrations include ordinary table/column creation and are not universally idempotent SQL scripts; Alembic version tracking controls which revisions run.

## Upload PDFs

```bash
mkdir -p vector_db/files
# Copy the PDFs you want to ingest into vector_db/files, then run:
uv run python vector_db/upload_to_db.py --directory vector_db/files
```

This is the existing CLI entry point, which uses script-local imports. Directory scanning processes immediate `*.pdf` children, not nested directories. The default directory is `files` relative to the process working directory, so pass `--directory` explicitly. Uploading calls the configured OpenAI API and writes database rows.

For extraction without generating embeddings or writing to the database:

```python
from vector_db.utils.text_processing import DocumentProcessor

processor = DocumentProcessor(chunk_size=2000, chunk_overlap=200)
doc_data = processor.process_pdf_file("path/to/document.pdf")
text_chunks = [chunk["content"] for chunk in doc_data["chunks"]]
```

For persistence, follow `store_document_with_embeddings()` in `upload_to_db.py`, which imports the active service model and supplies all required metadata fields. Do not pass the entire processor result directly to a model constructor.

## Configuration and behavior

The embedding model, API base URL, and timeout come from `llm_config.yaml` via service settings:

```yaml
api:
  openai:
    embedding_model: "text-embedding-3-large"
    timeout_ms: 30000
```

The model shown is the current configured model; the timeout above is an example. Local chunking and batching defaults are in `vector_db/embedding_config.yml`:

```yaml
text_processing:
  max_token_limit: 8000
chunking:
  default_chunk_size: 2000
  default_chunk_overlap: 200
file_processing:
  default_directory: "files"
embedding_service:
  batch_size: 100
  requests_per_minute: 3000
```

Chunk sizes and overlap are measured in characters. The runtime splitter cleans whitespace and filters chunks shorter than 50 characters. PyPDF2 text extraction does not provide an OCR pipeline for scanned PDFs.

`generate_embedding()` counts tokens with tiktoken and warns when a single input exceeds `max_token_limit`; it does not truncate or reject it. The batch upload path calls `generate_embeddings_batch()`, which does not perform that token check. Batch size is the number of texts in one embedding API request, not the number of parallel requests. The client delays between batches using `60 / requests_per_minute`; this is not a token-aware rate limiter. Errors are returned in `EmbeddingResult`; the wrapper does not implement its own retry loop.

When changing embedding models, ensure stored and query vectors use compatible models and dimensions. `get_model_dimensions()` is a name-based helper (3072 for names containing `large`, otherwise 1536), not a schema constraint or an exhaustive model registry.

## Search and index planning

Runtime search is implemented in `service/app/tools/climate_vector_tool.py`. It filters rows by the query embedding's model name, orders by cosine distance, limits the result count, then applies the configured minimum score to the returned rows. Vectors compared within a model must have compatible dimensions. Search works without an approximate vector index.

Do not apply a generic IVFFlat index directly to the unconstrained `embedding_vector` column. Inserting data does not turn its `VECTOR` type into a dimension-constrained type. The initial migration's commented suggestion to do this after insertion is outdated; no migration actually creates that index.

Before designing an index, inspect the stored data:

```sql
SELECT model_name, vector_dims(embedding_vector) AS dimensions, COUNT(*)
FROM document_embeddings
GROUP BY model_name, vector_dims(embedding_vector);

SELECT indexname, indexdef
FROM pg_indexes
WHERE tablename = 'document_embeddings';
```

Choose a dimension-constrained schema or cast expression, model filtering, operator class, and index type supported by the installed pgvector version and actual vector size. Ensure the search query matches the chosen indexed expression and predicate. An index recipe for another model or dimension is not automatically suitable for the currently configured model. Index compatibility and performance must be validated on the target database; this documentation does not prescribe an untested replacement DDL recipe.

## Verification and troubleshooting

- Connection failures: check the host/container URL distinction and `CA_DATABASE_URL`.
- Missing extension: check the database image/provider support and migration-role privileges.
- Missing metadata columns: apply the main service migrations, including `20251003_003723`.
- Embedding failures: inspect per-chunk errors and review API access, input size, and batching settings.
- Unexpected duplicates or missing chunks: check prior uploads and failed embedding results; uploads are not atomic completeness checks across all input chunks.

`service/tests/test_vector_db_insertion.py` contains read-only checks for an explicitly selected populated database using `VECTOR_TEST_DATABASE_URL`. It expects a particular GPC PDF and model, so it is not a generic smoke test for arbitrary uploads. Its dimension test checks model labels rather than actual vector dimensions; use `vector_dims()` when inspecting dimensions.

Keep API keys in the environment or an uncommitted `.env`, use appropriate database privileges, and apply document access controls as required by the deployment. These utilities do not themselves establish an upload API or a document authorization boundary.
