# Climate Advisor Vector Database

This directory holds the PDF ingestion utilities for Climate Advisor's
PostgreSQL/pgvector knowledge base. `upload_to_db.py` extracts PDF text, splits
it into chunks, generates OpenAI embeddings and stores each chunk in
`document_embeddings`. Setup and the upload command are in the service
[README](../README.md); uploading calls the paid OpenAI API and writes database rows.

## Layout and active model

The uploader and runtime search use the service model
`service/app/models/db/document_embedding.py`. `models/document.py` in this
directory is an unused alternative definition; do not build on it. Each
`DocumentEmbedding` row holds the vector, model name, filename, optional file
path, file type, chunk content, chunk index and chunk size.

Uploading the same PDFs again appends rows; the uploader does not deduplicate or
replace prior uploads. It skips chunks whose embedding failed (with a warning),
so a successful document commit does not guarantee every chunk was stored.

The uploader uses the batch embedding path (`generate_embeddings_batch()`),
which skips the token-limit check. The single-input `generate_embedding()` only
warns when an input exceeds `max_token_limit`; neither path truncates or rejects
oversized input.

## Search and index planning

Runtime search (`service/app/tools/climate_vector_tool.py`) filters rows by the
query embedding's model name, orders by cosine distance, limits the result count,
and only then drops rows below the configured minimum score. It works without an
approximate vector index.

The active model declares `embedding_vector` as `Vector(None)`: dimensions are not
fixed in the schema, and no migration creates an approximate vector-similarity
index. Do not apply a generic IVFFlat index to the unconstrained column, as the
commented suggestion in the initial migration does; inserting data does not make
the column dimension-constrained. Before designing an index, inspect the stored
data:

```sql
SELECT model_name, vector_dims(embedding_vector) AS dimensions, COUNT(*)
FROM document_embeddings
GROUP BY model_name, vector_dims(embedding_vector);
```

Then choose a dimension-constrained schema or cast expression, model filter,
operator class and index type supported by the installed pgvector version, and
make sure the search query matches the indexed expression and predicate. Validate
index compatibility and performance on the target database.

## Resetting the table

Do not drop only `document_embeddings` and reset or clear `alembic_version`, or
stamp an obsolete revision: the other service tables share that chain, so this
cannot safely reset the database. Use the normal service migration workflow
([migrations README](../service/migrations/README.md)).
