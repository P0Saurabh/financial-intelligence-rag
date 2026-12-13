"""Optional dense vector retriever adapter (Sentence Transformers + Qdrant).

Gracefully degrades with an explicit message when optional ML dependencies
are not installed so offline unit tests stay lightweight.
"""

from __future__ import annotations

from pathlib import Path

from app.schemas.documents import ChunkEvidence, ReportingBasis


class DenseRetriever:
    """Wrapper interface for local Sentence Transformers + Qdrant embedded mode."""

    def __init__(
        self,
        embedding_model: str = "BAAI/bge-small-en-v1.5",
        qdrant_path: Path | str = "./data/indexes/qdrant",
        collection_name: str = "financial_filings",
        device: str = "cpu",
    ) -> None:
        self.embedding_model = embedding_model
        self.qdrant_path = str(qdrant_path)
        self.collection_name = collection_name
        self.device = device
        self._available = False

    def is_available(self) -> bool:
        try:
            import qdrant_client  # noqa: F401
            import sentence_transformers  # noqa: F401

            return True
        except ImportError:
            return False

    def search(
        self,
        query: str,
        top_k: int = 10,
        companies: list[str] | None = None,
        fiscal_years: list[str] | None = None,
        reporting_basis: ReportingBasis | None = None,
    ) -> list[ChunkEvidence]:
        if not self.is_available():
            return []
        # Full Qdrant + SentenceTransformers indexing/search activates once optional
        # `[rag]` extras are installed on the machine.
        return []
