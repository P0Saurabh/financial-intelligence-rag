"""Retrieval quality metrics: Recall@K, Precision@K, MRR, and nDCG@K."""

from __future__ import annotations

import math


def recall_at_k(retrieved_ids: list[str], relevant_ids: set[str], k: int) -> float:
    if not relevant_ids or k <= 0:
        return 0.0
    top_k = set(retrieved_ids[:k])
    return len(top_k & relevant_ids) / len(relevant_ids)


def precision_at_k(retrieved_ids: list[str], relevant_ids: set[str], k: int) -> float:
    if k <= 0:
        return 0.0
    top_k = retrieved_ids[:k]
    if not top_k:
        return 0.0
    hits = sum(1 for item in top_k if item in relevant_ids)
    return hits / k


def reciprocal_rank(retrieved_ids: list[str], relevant_ids: set[str]) -> float:
    for rank, item in enumerate(retrieved_ids, start=1):
        if item in relevant_ids:
            return 1.0 / rank
    return 0.0


def mean_reciprocal_rank(
    all_retrieved: list[list[str]], all_relevant: list[set[str]]
) -> float:
    if not all_retrieved or len(all_retrieved) != len(all_relevant):
        return 0.0
    return sum(
        reciprocal_rank(ret, rel) for ret, rel in zip(all_retrieved, all_relevant)
    ) / len(all_retrieved)


def ndcg_at_k(retrieved_ids: list[str], relevant_ids: set[str], k: int) -> float:
    """Binary-relevance nDCG@K."""
    if not relevant_ids or k <= 0:
        return 0.0
    dcg = 0.0
    for idx, item in enumerate(retrieved_ids[:k], start=1):
        if item in relevant_ids:
            dcg += 1.0 / math.log2(idx + 1)
    ideal_hits = min(len(relevant_ids), k)
    idcg = sum(1.0 / math.log2(idx + 1) for idx in range(1, ideal_hits + 1))
    return dcg / idcg if idcg > 0 else 0.0
