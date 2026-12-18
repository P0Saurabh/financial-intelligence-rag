"""Reranker adapter with IDF-weighted stopword-aware CPU fallback.

Replaces naive unweighted token overlap (which regressed V2-V4 Recall@5 on
FinanceBench from 0.6111 to 0.5322 because common words outweighed rare
company/metric terms). Now preserves retrieval signal and rewards rare IDF
matches plus exact query bigrams.
"""

from __future__ import annotations

import math
from collections import Counter

from app.retrieval.bm25 import tokenize
from app.schemas.documents import ChunkEvidence

_STOPWORDS = frozenset(
    {
        "a",
        "an",
        "and",
        "are",
        "as",
        "at",
        "be",
        "by",
        "did",
        "do",
        "does",
        "for",
        "from",
        "give",
        "has",
        "have",
        "how",
        "in",
        "is",
        "it",
        "its",
        "much",
        "of",
        "on",
        "or",
        "per",
        "please",
        "provide",
        "relying",
        "response",
        "shown",
        "that",
        "the",
        "their",
        "this",
        "to",
        "using",
        "was",
        "were",
        "what",
        "which",
        "who",
        "with",
        "year",
        "years",
    }
)


def _content_tokens(text: str) -> list[str]:
    return [t for t in tokenize(text) if t not in _STOPWORDS]


class LightweightReranker:
    """Deterministic IDF-weighted + bigram reranker (CPU-safe, zero ML deps)."""

    def rerank(
        self, query: str, candidates: list[ChunkEvidence], top_k: int = 5
    ) -> list[ChunkEvidence]:
        if not candidates:
            return []
        q_tokens = _content_tokens(query)
        if not q_tokens:
            return candidates[:top_k]

        q_set = set(q_tokens)
        q_bigrams = {(q_tokens[i], q_tokens[i + 1]) for i in range(len(q_tokens) - 1)}

        # Compute IDF over candidate pool so rare company/metric terms dominate
        n_docs = len(candidates)
        df: Counter[str] = Counter()
        doc_tokens_list: list[list[str]] = []
        for chunk in candidates:
            toks = _content_tokens(chunk.text)
            doc_tokens_list.append(toks)
            for t in set(toks):
                df[t] += 1

        idf_map = {
            t: math.log(1.0 + (n_docs - df.get(t, 0) + 0.5) / (df.get(t, 0) + 0.5)) for t in q_set
        }
        total_idf = sum(idf_map.values()) or 1.0

        # Normalize incoming retrieval scores to [0, 1]
        raw_scores = [c.score or 0.0 for c in candidates]
        max_raw = max(raw_scores) or 1.0

        rescored: list[tuple[float, ChunkEvidence]] = []
        for chunk, doc_toks, raw_score in zip(candidates, doc_tokens_list, raw_scores):
            doc_set = set(doc_toks)
            matched_idf = sum(idf_map[t] for t in q_set if t in doc_set)
            idf_coverage = matched_idf / total_idf

            bigram_score = 0.0
            if q_bigrams and len(doc_toks) >= 2:
                doc_bigrams = {(doc_toks[i], doc_toks[i + 1]) for i in range(len(doc_toks) - 1)}
                bigram_score = len(q_bigrams & doc_bigrams) / len(q_bigrams)

            norm_base = raw_score / max_raw
            combined = 0.65 * norm_base + 0.25 * idf_coverage + 0.10 * bigram_score
            rescored.append((combined, chunk.model_copy(update={"score": round(combined, 6)})))

        rescored.sort(key=lambda item: item[0], reverse=True)
        return [chunk for _, chunk in rescored[:top_k]]


class CrossEncoderReranker:
    """Optional learned reranking with explicit lexical fallback."""

    def __init__(self, model_name: str, device: str = "cpu"):
        self.model_name, self.device = model_name, device
        self.model = None
        self.fallback = LightweightReranker()

    def rerank(self, query, candidates, top_k=5):
        if not candidates:
            return []
        try:
            from sentence_transformers import CrossEncoder

            if self.model is None:
                self.model = CrossEncoder(self.model_name, device=self.device)
            scores = self.model.predict([(query, c.text) for c in candidates])
            ranked = sorted(zip(scores, candidates), key=lambda x: float(x[0]), reverse=True)
            return [c.model_copy(update={"score": float(score)}) for score, c in ranked[:top_k]]
        except (ImportError, OSError, RuntimeError, ValueError):
            return self.fallback.rerank(query, candidates, top_k)
