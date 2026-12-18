"""Opt-in SentenceTransformer + Qdrant retrieval. Explicit indexing, no model downloads at startup."""

from __future__ import annotations

import hashlib
import threading
import uuid

from app.retrieval.bm25 import matches_filters
from app.schemas.documents import ChunkEvidence
from app.verification.verifier import detect_prompt_injection


class DenseRetriever:
    def __init__(
        self,
        embedding_model="BAAI/bge-small-en-v1.5",
        qdrant_path="./data/indexes/qdrant",
        collection_name="financial_filings",
        device="cpu",
        store=None,
        remote_url=None,
    ):
        self.embedding_model = embedding_model
        self.qdrant_path = str(qdrant_path)
        self.collection_name = (
            collection_name + "_" + hashlib.sha256(embedding_model.encode()).hexdigest()[:10]
        )
        self.device, self.store, self.remote_url = device, store, remote_url
        self._model = self._client = None
        self._lock = threading.RLock()

    def is_available(self):
        try:
            import qdrant_client  # noqa: F401
            import sentence_transformers  # noqa: F401

            return True
        except ImportError:
            return False

    def _load(self):
        if not self.is_available():
            raise RuntimeError("Install backend[rag] for dense retrieval.")
        from qdrant_client import QdrantClient
        from sentence_transformers import SentenceTransformer

        if self._model is None:
            self._model = SentenceTransformer(self.embedding_model, device=self.device)
        if self._client is None:
            config = {"url": self.remote_url} if self.remote_url else {"path": self.qdrant_path}
            self._client = QdrantClient(**config)
        return self._client, self._model

    @staticmethod
    def _digest(c):
        return hashlib.sha256(c.text.encode()).hexdigest()

    def build_index(self, chunks: list[ChunkEvidence], batch_size=32):
        """Run explicitly offline; only use a dedicated collection for this workspace."""
        from qdrant_client import models

        with self._lock:
            client, model = self._load()
            clean = [c for c in chunks if not detect_prompt_injection(c.text)]
            if not clean:
                raise ValueError("No safe evidence to index.")
            # Build in a new collection name; publish only after all batches succeed.
            name = self.collection_name + "_build_" + uuid.uuid4().hex[:10]
            client.create_collection(
                name,
                vectors_config=models.VectorParams(
                    size=model.get_sentence_embedding_dimension(), distance=models.Distance.COSINE
                ),
            )
            for start in range(0, len(clean), batch_size):
                batch = clean[start : start + batch_size]
                vectors = model.encode(
                    [c.text for c in batch], normalize_embeddings=True, show_progress_bar=False
                )
                client.upsert(
                    name,
                    points=[
                        models.PointStruct(
                            id=str(uuid.uuid5(uuid.NAMESPACE_URL, c.evidence_id)),
                            vector=v.tolist(),
                            payload={
                                "evidence_id": c.evidence_id,
                                "digest": self._digest(c),
                                "company": c.company.lower(),
                                "year": c.fiscal_year.upper(),
                                "basis": c.reporting_basis.value,
                            },
                        )
                        for c, v in zip(batch, vectors)
                    ],
                )
            # Local and remote Qdrant support aliases. The alias swap is atomic.
            aliases = {a.alias_name for a in client.get_aliases().aliases}
            actions = []
            if self.collection_name in aliases:
                actions.append(
                    models.DeleteAliasOperation(
                        delete_alias=models.DeleteAlias(alias_name=self.collection_name)
                    )
                )
            actions.append(
                models.CreateAliasOperation(
                    create_alias=models.CreateAlias(
                        collection_name=name, alias_name=self.collection_name
                    )
                )
            )
            client.update_collection_aliases(actions)
            return len(clean)

    def search(self, query, top_k=10, companies=None, fiscal_years=None, reporting_basis=None):
        if not self.store:
            raise RuntimeError("Dense retrieval requires a metadata store.")
        from qdrant_client import models  # optional dependency

        with self._lock:
            client, model = self._load()
            if not client.collection_exists(self.collection_name):
                raise RuntimeError(
                    "Run scripts/build_dense_index.py before enabling dense retrieval."
                )
            conditions = []
            for field, values in [
                ("company", [v.lower() for v in companies or []]),
                ("year", [v.upper() for v in fiscal_years or []]),
                ("basis", [reporting_basis.value] if reporting_basis else []),
            ]:
                if values:
                    conditions.append(
                        models.FieldCondition(key=field, match=models.MatchAny(any=values))
                    )
            vector = model.encode(query, normalize_embeddings=True).tolist()
            hits = client.query_points(
                self.collection_name,
                query=vector,
                query_filter=models.Filter(must=conditions),
                limit=top_k * 2,
                with_payload=True,
            ).points
            result = []
            for hit in hits:
                payload = hit.payload or {}
                c = self.store.get_chunk(payload.get("evidence_id", ""))
                if (
                    c
                    and self._digest(c) == payload.get("digest")
                    and matches_filters(c, companies, fiscal_years, reporting_basis)
                    and not detect_prompt_injection(c.text)
                ):
                    result.append(c.model_copy(update={"score": float(hit.score)}))
            return result[:top_k]
