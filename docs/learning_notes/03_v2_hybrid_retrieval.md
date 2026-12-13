# Learning Note 03 — V2 Hybrid Retrieval, RRF & Reranking

## 1. Architecture & Data Flow
`Subqueries + metadata filters` → `BM25 (sparse)` + `Dense (optional Qdrant/BGE)` → `Reciprocal Rank Fusion (RRF)` → `Reranker` → `Deduplicated Top-K`.

## 2. Why It Exists
- Dense embeddings miss exact tickers, FY labels (`FY2024`), and exact line-item terms.
- BM25 misses paraphrases and conceptual similarity.
- Metadata filters prevent cross-company or wrong-year contamination.

## 3. Math / Algorithmic Intuition
- **Okapi BM25:** Balances term frequency saturation (`k1=1.5`) and document length normalization (`b=0.75`) weighted by IDF.
- **Reciprocal Rank Fusion (RRF):** `score(d) = Σ 1 / (k + rank(d))` with `k=60`. Rank-based, so it combines incompatible score scales (BM25 unbounded scores vs cosine similarity `[-1, 1]`) cleanly without normalization hacks.

## 4. Key Files & Functions
- `backend/app/retrieval/bm25.py`: `BM25Retriever`, `matches_filters`, `tokenize`
- `backend/app/retrieval/fusion.py`: `reciprocal_rank_fusion`
- `backend/app/retrieval/dense.py`: `DenseRetriever` (optional `[rag]` adapter)
- `backend/app/reranking/reranker.py`: `LightweightReranker`

## 5. Common Bugs & Debugging Tips
- **Duplicate `evidence_id`s** inflating RRF score — prevented by `seen_in_list` inside `reciprocal_rank_fusion`.
- **Over-strict filters** returning 0 results — handled by V4's bounded retry broadening.

## 6. 5 Interview Questions
1. Why does RRF work better than raw score addition across BM25 and cosine similarity?
2. What do `k1` and `b` control in BM25?
3. Why filter by `company` and `fiscal_year` *before* or *during* retrieval rather than only in the prompt?
4. When is a cross-encoder reranker worth the latency cost?
5. Why keep a lightweight CPU-safe fallback reranker?

## 7. Hands-On Exercise
Test `reciprocal_rank_fusion` with `k=10` vs `k=60` and inspect how strongly rank-1 documents dominate the fused ordering.
