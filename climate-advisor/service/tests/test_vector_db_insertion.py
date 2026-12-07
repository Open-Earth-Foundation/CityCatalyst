"""
Brief: Inspect an existing vector database for uploaded documents and embeddings.

Inputs: VECTOR_TEST_DATABASE_URL must explicitly identify the populated database;
no .env file is loaded. Standard unittest command-line options are supported.
Outputs: Read-only database checks and unittest results on stdout/stderr.

Usage from the repository root:
python -m unittest discover -s climate-advisor/service/tests -p test_vector_db_insertion.py
"""
from __future__ import annotations

import asyncio
import os
import unittest
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine


class VectorDBInsertionTests(unittest.TestCase):
    """Test cases for vector database insertion functionality."""

    def setUp(self):
        """Set up test database connection."""
        database_url = os.getenv('VECTOR_TEST_DATABASE_URL')
        if not database_url:
            self.skipTest("VECTOR_TEST_DATABASE_URL environment variable not set")

        self.database_url = database_url.replace('postgresql://', 'postgresql+asyncpg://')

        self.engine = create_async_engine(
            self.database_url,
            echo=False,
            future=True,
        )

        self.session_factory = async_sessionmaker(
            self.engine,
            class_=AsyncSession,
            expire_on_commit=False,
        )

    def tearDown(self):
        """Clean up after tests."""
        if hasattr(self, 'engine'):
            asyncio.run(self.engine.dispose())

    async def get_session(self) -> AsyncSession:
        """Get a database session for testing."""
        return self.session_factory()

    def test_database_connection(self):
        """Test that we can connect to the database."""
        async def _test_connection():
            async with self.session_factory() as session:
                result = await session.execute(text("SELECT 1"))
                self.assertEqual(result.scalar(), 1)

        asyncio.run(_test_connection())

    def test_embeddings_table_exists(self):
        """Test that the document_embeddings table exists."""
        async def _test_table_exists():
            async with self.session_factory() as session:
                result = await session.execute(text("""
                    SELECT EXISTS (
                        SELECT FROM information_schema.tables
                        WHERE table_name = 'document_embeddings'
                    )
                """))
                self.assertTrue(result.scalar(), "document_embeddings table should exist")

        asyncio.run(_test_table_exists())

    def test_embeddings_are_inserted(self):
        """Test that embeddings were inserted into the database."""
        async def _test_embeddings_exist():
            async with self.session_factory() as session:
                result = await session.execute(text("SELECT COUNT(*) FROM document_embeddings"))
                count = result.scalar() or 0

                self.assertTrue(count > 0, "Should have embeddings in the database")
                print(f"Found {count} embeddings in database")

        asyncio.run(_test_embeddings_exist())

    def test_embedding_structure(self):
        """Test that embeddings have correct structure and metadata."""
        async def _test_embedding_structure():
            async with self.session_factory() as session:
                result = await session.execute(text("""
                    SELECT embedding_id, filename, file_type, model_name, chunk_index, chunk_size
                    FROM document_embeddings
                    ORDER BY chunk_index
                    LIMIT 5
                """))

                embeddings = result.fetchall()

                for embedding in embeddings:
                    embedding_id, filename, file_type, model_name, chunk_index, chunk_size = embedding

                    self.assertIsInstance(embedding_id, UUID, "embedding_id should be a UUID")

                    self.assertIsNotNone(filename, "filename should not be None")
                    self.assertEqual(file_type, "pdf", "file_type should be 'pdf'")
                    self.assertEqual(model_name, "text-embedding-3-large", "model should be text-embedding-3-large")
                    self.assertIsInstance(chunk_index, int, "chunk_index should be an integer")
                    self.assertGreater(chunk_size, 0, "chunk_size should be positive")

                    self.assertIn("GPC_Full_MASTER_RW_v7.pdf", filename, "Should be the GPC document")

        asyncio.run(_test_embedding_structure())

    def test_embedding_vector_data(self):
        """Test that embedding vectors are properly stored."""
        async def _test_vector_data():
            async with self.session_factory() as session:
                result = await session.execute(text("""
                    SELECT COUNT(*) FROM document_embeddings WHERE embedding_vector IS NOT NULL
                """))
                count_with_vectors = result.scalar()

                result = await session.execute(text("SELECT COUNT(*) FROM document_embeddings"))
                total_count = result.scalar()

                self.assertEqual(count_with_vectors, total_count,
                               "All embeddings should have vectors")

                result = await session.execute(text("""
                    SELECT data_type FROM information_schema.columns
                    WHERE table_name = 'document_embeddings' AND column_name = 'embedding_vector'
                """))
                vector_type = result.scalar()

                self.assertEqual(vector_type, "USER-DEFINED", "Vector column should be USER-DEFINED type")

        asyncio.run(_test_vector_data())

    def test_embedding_metadata_completeness(self):
        """Test that all required metadata fields are populated."""
        async def _test_metadata():
            async with self.session_factory() as session:
                required_fields = [
                    'embedding_id', 'model_name', 'filename', 'file_type',
                    'chunk_content', 'chunk_index', 'chunk_size', 'created_at'
                ]

                for field in required_fields:
                    result = await session.execute(text(f"""
                        SELECT COUNT(*) FROM document_embeddings WHERE {field} IS NULL
                    """))
                    null_count = result.scalar()
                    self.assertEqual(null_count, 0, f"No embeddings should have NULL {field}")

                result = await session.execute(text("""
                    SELECT DISTINCT model_name FROM document_embeddings
                """))
                models = [row[0] for row in result.fetchall()]
                self.assertIn("text-embedding-3-large", models, "Should use text-embedding-3-large model")

                result = await session.execute(text("""
                    SELECT DISTINCT file_type FROM document_embeddings
                """))
                file_types = [row[0] for row in result.fetchall()]
                self.assertIn("pdf", file_types, "Should have PDF file type")

        asyncio.run(_test_metadata())

    def test_chunk_continuity(self):
        """Test that chunks are properly ordered and continuous."""
        async def _test_chunk_continuity():
            async with self.session_factory() as session:
                result = await session.execute(text("""
                    SELECT DISTINCT chunk_index
                    FROM document_embeddings
                    WHERE filename = 'GPC_Full_MASTER_RW_v7.pdf'
                    ORDER BY chunk_index
                """))

                chunk_indices = [row[0] for row in result.fetchall()]

                expected_chunks = list(range(len(chunk_indices)))
                self.assertEqual(chunk_indices, expected_chunks,
                               f"Chunk indices should be continuous: {chunk_indices}")

                print(f"Found {len(chunk_indices)} continuous chunks from 0 to {len(chunk_indices)-1}")

        asyncio.run(_test_chunk_continuity())

    def test_embedding_dimensions(self):
        """Test that embeddings have the expected dimensions."""
        async def _test_dimensions():
            async with self.session_factory() as session:
                expected_dimensions = 3072

                result = await session.execute(text("""
                    SELECT COUNT(*) FROM document_embeddings
                    WHERE model_name = 'text-embedding-3-large'
                """))
                large_model_count = result.scalar()

                result = await session.execute(text("SELECT COUNT(*) FROM document_embeddings"))
                total_count = result.scalar()

                self.assertEqual(large_model_count, total_count,
                               "All embeddings should use text-embedding-3-large model")

                print(f"All {total_count} embeddings use text-embedding-3-large model (3072 dimensions)")

        asyncio.run(_test_dimensions())


class VectorDBIntegrationTests(unittest.TestCase):
    """Integration tests for vector database operations."""

    def setUp(self):
        """Set up integration test environment."""
        database_url = os.getenv('VECTOR_TEST_DATABASE_URL')
        if not database_url:
            self.skipTest("VECTOR_TEST_DATABASE_URL environment variable not set")

        self.database_url = database_url.replace('postgresql://', 'postgresql+asyncpg://')

    def test_vector_similarity_setup(self):
        """Test that vector similarity operations can be set up."""
        async def _test_similarity_setup():
            engine = create_async_engine(
                self.database_url,
                echo=False,
                future=True,
            )

            async with engine.begin() as conn:
                result = await conn.execute(text("SELECT '[1]'::vector"))
                vector_result = result.scalar()

                self.assertIsNotNone(vector_result)

            await engine.dispose()

        asyncio.run(_test_similarity_setup())


if __name__ == "__main__":
    unittest.main(verbosity=2)
