"""Reranker adapter with CPU-safe lexical overlap fallback."""

from __future__ import annotations

from app.retrieval.bm25 import tokenize
from app.schemas.documents import ChunkEvidence


class LightweightReranker:
    """Deterministic lexical-coverage reranker used when cross-encoder isn't loaded."""

    def rerank(
        self, query: str, candidates: list[ChunkEvidence], top_k: int = 5
    ) -> list[ChunkEvidence]:
        if not candidates:
            return []
        q_terms = set(tokenize(query))
        if not q_terms:
            return candidates[:top_k]

        rescored: list[tuple[float, ChunkEvidence]] = []
        for chunk in candidates:
            doc_terms = set(tokenize(chunk.text))
            overlap = len(q_terms & doc_terms) / len(q_terms)
            base_score = chunk.score or 0.0
            combined = 0.6 * overlap + 0.4 * min(base_score, 1.0)
            rescored.append(
                (combined, chunk.model_copy(update={"score": round(combined, 6)}))
            )
        rescored.sort(key=lambda item: item[0], reverse=True)
        return [chunk for _, chunk in rescored[:top_k]]
