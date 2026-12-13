# Learning Note 02 — V1 Baseline & Locked Evaluation Harness

## 1. Architecture & Data Flow
`Fixed-size chunks` → `BM25 / Dense retrieval` → `Top-K evidence` → `Extractive or Ollama answer` → `evaluation/experiments/runner.py` → `evaluation/results/*.json`.

## 2. Why It Exists
You cannot claim an advanced RAG pipeline is "better" without a simple, reproducible baseline measured on the **exact same** corpus and test questions.

## 3. Math / Algorithmic Intuition
- **Recall@K:** `|TopK ∩ Relevant| / |Relevant|` — did the right evidence show up at all?
- **Precision@K:** `|TopK ∩ Relevant| / K` — how noisy is the top-K context?
- **MRR:** Average of `1 / rank_of_first_relevant_item` — rewards putting the right page first.
- **nDCG@K:** Rewards relevant items placed higher using logarithmic discount `1 / log2(rank + 1)`.

## 4. Key Files & Functions
- `backend/app/chunking/chunker.py`: `chunk_fixed_size`
- `evaluation/metrics/retrieval.py`: `recall_at_k`, `precision_at_k`, `mean_reciprocal_rank`, `ndcg_at_k`
- `evaluation/metrics/answers.py`: `numerical_match`, `citation_precision`, `citation_coverage`, `abstention_precision_recall`
- `evaluation/experiments/runner.py`: `run_benchmark`

## 5. Common Bugs & Debugging Tips
- **Track conflation:** Never compare `extracted_evidence_pages` Recall@5 directly against full 300-page PDF Recall@5 without labeling the track.
- **Leakage:** Never pass expected answers or gold page IDs into the retriever.

## 6. 5 Interview Questions
1. Why build V1 before adding LangChain, rerankers, or agents?
2. Why is Recall@5 often more informative than Precision@5 for RAG?
3. What does MRR capture that Recall@5 misses?
4. Why measure p50 and p95 latency instead of only mean latency?
5. Why use relative + absolute tolerance in `numerical_match`?

## 7. Hands-On Exercise
Run `chunk_fixed_size` with `chunk_size=400` vs `chunk_size=1200` on a sample page and observe how chunk count and table boundary splits change.
