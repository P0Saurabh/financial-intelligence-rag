# Evaluation & Benchmark Plan

> **Rule:** Zero invented metrics. Set improvement targets **after** measuring the V1 baseline on real data, never before.

---

## 1. Fair Comparison Protocol

All four system versions (**V1, V2, V3, V4**) must be evaluated under controlled, comparable conditions:
- Same indexed document corpus
- Same held-out evaluation questions
- Same local generation model (same quantization/settings)
- Comparable retrieval / token budgets
- Random seeds logged where applicable

---

## 2. Metrics Tracked

### Retrieval Metrics (Full-Corpus Track)
- **Recall@K** (`K = 5, 10`) — Did the right page/chunk appear in top-K?
- **Precision@K** — How much of top-K is actually relevant?
- **MRR** (Mean Reciprocal Rank) — How high is the first relevant evidence item?
- **nDCG@K** — Ranking quality when graded relevance labels are available.

### Answer & Reasoning Metrics
- **Exact Match (EM)** — Where exact normalized string/number comparison applies.
- **Numerical Accuracy** — Within predefined tolerance after explicit unit/scale normalization.
- **Qualitative Correctness** — Graded rubric on a human-reviewed subset.

### Grounding, Verification & Abstention Metrics
- **Citation Precision** — Fraction of cited pages/chunks that actually support the claim.
- **Citation Coverage** — Fraction of material claims that carry a valid citation or calc trace.
- **Unsupported Claim Rate** — Claims lacking verified evidence (lower is better).
- **Abstention Precision & Recall** — Measured on an explicit unanswerable / noncomparable subset.

### System & Cost Metrics
- **Latency** — p50 and p95 end-to-end query latency (seconds).
- **Indexing Time** — Seconds/minutes per PDF.
- **Memory Footprint** — Peak RAM / VRAM (GB).
- **Token Usage** — Prompt + completion tokens per query.
- **Monetary Cost** — Target: **₹0.00** (zero paid services).

---

## 3. Version Results Table (Live Tracking)

![Omnifex AI Pipeline Evolution and Measured Recall@5 Benchmark](assets/omnifex_pipeline_evolution.jpg)

**First real run — Track: `financebench_extracted_pages`** (`150` real FinanceBench questions, `84` SEC filings, `189` extracted evidence pages, `bm25_extractive_no_llm`, no dense embeddings or cross-encoder loaded yet):

| Version | Description | Recall@5 | Precision@5 | MRR | nDCG@5 | p95 Latency |
|---|---|---|---|---|---|---|
| **V1** | BM25 only (baseline) | **0.6111** | **0.1493** | **0.4264** | **0.4626** | 34.31 ms |
| **V2 (before fix)** | BM25 + RRF + unweighted token-overlap reranker | 0.5322 | 0.1307 | 0.3714 | 0.3985 | 38.52 ms |
| **V2 (after IDF fix)** | BM25 + RRF + IDF-weighted bigram reranker | **0.5978** | **0.1467** | **0.4251** | **0.4589** | 38.36 ms |
| **V3 (after IDF fix)** | V2 + structured fact & Decimal calc lookup | 0.5978 | 0.1467 | 0.4251 | 0.4589 | 53.35 ms |
| **V4 (after IDF fix)** | V3 + bounded retry & programmatic verification | 0.5978 | 0.1467 | 0.4251 | 0.4589 | 39.21 ms |

> **Honest diagnostic finding:** Replacing the unweighted token-overlap fallback reranker with an IDF-weighted, stopword-aware, bigram reranker recovered **+6.56 pp Recall@5** (`0.5322 → 0.5978`), **+0.0537 MRR**, and **+0.0604 nDCG@5**. Pure BM25 (`V1`) still slightly leads (`0.6111` Recall@5) because lexical heuristics lack semantic understanding — justifying a true cross-encoder (`bge-reranker-base`) + dense embeddings (`bge-m3`) on the upcoming RTX 5050 laptop. Full-corpus PDF retrieval, live LLM numerical accuracy, citation precision, and abstention metrics remain **Pending**.

**Latest run (18 December 2026) — Track: `financebench_extracted_pages_corpus_filters`** (`150` real FinanceBench questions, cached BM25 + corpus-aware company/year filters, no dense model/cross-encoder/LLM):

| Version | Recall@5 | MRR | nDCG@5 | p95 Latency |
|---|---:|---:|---:|---:|
| **V1** | **0.8678** | 0.6442 | 0.6970 | 9.25 ms |
| **V2** | 0.8656 | **0.6630** | **0.7075** | 10.58 ms |
| **V3** | 0.8656 | **0.6630** | **0.7075** | 12.86 ms |
| **V4** | 0.8656 | **0.6630** | **0.7075** | 12.08 ms |

> Note: This diagnostic uses corpus-aware company/year filters on the isolated extracted-page corpus (`precision_at_5`: `0.2173` on V1). It is not directly comparable to the unfiltered Dec 13 run, is not a full-PDF retrieval test, and does not measure final answer accuracy.

---

## 4. Planned Ablations

Run ablations one toggle at a time to verify what actually helps (more complex ≠ automatically better):
1. Dense-only vs. BM25-only vs. Hybrid (RRF)
2. With vs. without cross-encoder reranker
3. Fixed chunks vs. recursive vs. section-/table-aware chunks
4. LLM math vs. allowlisted `Decimal` calculator tools
5. Single-pass compose vs. LangGraph bounded verify + retry loop

---

## 5. Per-Query Evaluation Log Schema

Every evaluated query must save a structured record (`evaluation/results/`):
- `run_id`, `version`, `timestamp`, `model_name`, `config_hash`, `seed`
- `query_id`, `track` (`full_corpus` | `gold_evidence`), `question`, `expected_answer`
- `retrieved_chunk_ids`, `selected_evidence_ids`, `calculation_trace`
- `actual_answer`, `verification_label`
- `correctness_flags`, `latency_ms`, `tokens_in`, `tokens_out`
- `error_category` (see taxonomy below)

---

## 6. Error Taxonomy

| Category | Meaning |
|---|---|
| `retrieval_miss` | Correct page/table was not retrieved in top-K |
| `wrong_period_or_company` | Retrieved facts from wrong FY, company, or consolidated/standalone basis |
| `parsing_or_table_error` | OCR failure, lost table header, shifted columns, missing footnote |
| `unit_or_currency_mismatch` | Mixed crores/millions/lakhs or currencies |
| `calculation_error` | Wrong formula, operand, or sign |
| `hallucinated_claim` | Statement not supported by retrieved evidence |
| `citation_mismatch` | Cited page/chunk does not contain the stated fact |
| `false_abstention` | Refused a question that actually had sufficient evidence |
| `missed_abstention` | Answered an unanswerable / noncomparable question |

## 18 December 2026 audit rerun — extracted evidence pages only

The corrected runner builds a temporary FinanceBench-only corpus from the existing database and records retrieval IDs separately from structured operand citations. Plan now recognizes corpus company names and four-digit years. This is a diagnostic on a selected evidence-page corpus (150 questions), not full filings, and is not directly comparable to the historical results above. No live LLM/dense embeddings or cross-encoder were used.

| Version | Recall@5 | Precision@5 | MRR | nDCG@5 | p95 ms |
|---|---:|---:|---:|---:|---:|
| V1 | .8678 | .2173 | .6442 | .6970 | 9.25 |
| V2 | .8656 | .2160 | .6630 | .7075 | 10.58 |
| V3 | .8656 | .2160 | .6630 | .7075 | 12.86 |
| V4 | .8656 | .2160 | .6630 | .7075 | 12.08 |

The strict pipeline abstains on unreviewed extracted facts; these numbers must not be interpreted as answer accuracy. Full-document retrieval, reviewed numerical answer evaluation and live ML integration benchmarks remain pending. See `evaluation/results/*_20261218T14425*Z.json`.

---

## Public edition tests

Run from `web/` with `npm test`, and from the repository root with `python -m pytest backend/tests/test_public_data.py`.

| Suite | What it checks |
|---|---|
| Question set (`web/test/questions.ts`, `reviewed.tsv`) | Over 1,000 questions with their expected plan or refusal, run on the real data |
| Unknown-word property | Adding a random unknown word to a question never gives a verified answer |
| Round trip | A suggested question is read back as the plan it came from |
| Suggestions | Every suggestion shown with a declined answer can itself be answered |
| Engine | Growth, splits, losses, negative equity, currencies and gaps in series |
| Worker and MCP | Limits, methods, errors, caching and protocol messages |
| Data | Fiscal year labels, tag choices, known company figures and a regression test for each corrected measure |

`reviewed.tsv` records engine output that was reviewed by eye. It guards against regressions and is not an independent benchmark, so no accuracy percentage is claimed from it.

An adversarial review of the first version ran about 690 questions. The figures it recomputed matched the data, but many answers ignored a word in the question. The planner was rebuilt to decline unless every word is understood, and those questions are now in the test set.
