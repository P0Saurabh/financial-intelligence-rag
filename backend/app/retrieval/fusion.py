"""Reciprocal Rank Fusion (RRF) and evidence deduplication."""

from __future__ import annotations

from app.schemas.documents import ChunkEvidence


def reciprocal_rank_fusion(
    ranked_lists: list[list[ChunkEvidence]],
    k: int = 60,
    top_k: int = 10,
) -> list[ChunkEvidence]:
    """Fuse multiple ranked evidence lists using RRF: sum(1 / (k + rank)).

    Uses 1-based ranks and deduplicates strictly by `evidence_id`.
    """
    scores: dict[str, float] = {}
    items: dict[str, ChunkEvidence] = {}

    for results in ranked_lists:
        seen_in_list: set[str] = set()
        for rank, chunk in enumerate(results, start=1):
            eid = chunk.evidence_id
            if eid in seen_in_list:
                continue
            seen_in_list.add(eid)
            scores[eid] = scores.get(eid, 0.0) + (1.0 / (k + rank))
            if eid not in items:
                items[eid] = chunk

    fused = sorted(scores.items(), key=lambda pair: pair[1], reverse=True)[:top_k]
    return [
        items[eid].model_copy(update={"score": round(score, 6)})
        for eid, score in fused
    ]
