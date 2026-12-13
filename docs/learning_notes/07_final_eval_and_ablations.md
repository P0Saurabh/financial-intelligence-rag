# Learning Note 07 — Real Eval Findings, Bug Fixes & Ablation Lessons

This note documents **four real bugs we hit on actual corporate data** during development and how each was diagnosed and fixed — strong material for technical interviews.

---

## 1. Unweighted Token-Overlap Reranker Regression (`-7.9 pp`)
- **Symptom:** On `150` real `FinanceBench` questions, `V2–V4` scored **lower** (`Recall@5 = 0.5322`) than simple `V1` BM25 (`0.6111`).
- **Root cause:** Unweighted token overlap treated common stopwords (`the`, `of`, `in`, `what`, `year`) equally with rare financial entities (`3M`, `CapEx`, `Amcor`).
- **Fix:** Upgraded `LightweightReranker` to **IDF-weighted, stopword-aware, bigram + RRF-preserving** scoring.
- **Measured result:** Recovered **`0.5322 → 0.5978` (`+6.56 pp Recall@5`)**, MRR `0.3714 → 0.4251`, nDCG@5 `0.3985 → 0.4589`.
- **Takeaway:** Always run ablations — never assume "more complex" means "more accurate."

## 2. Noisy Regex Facts Colliding with Official Datasheet Facts
- **Symptom:** After ingesting the official TCS Excel datasheet alongside regex-extracted PDF numbers, `operating_margin_pct` emitted bogus duplicates (`6683800.00%`) and `FY2026 → FY2026` growth.
- **Fix:** Added `_dedupe_preferred_facts()` preferring `gold_official_datasheet` facts over regex PDF facts, and required distinct fiscal years for YoY growth.
- **Measured result:** Exact clean output — TCS FY25→FY26 revenue growth **`4.58%`**, operating margins **`24.62%` (FY24)**, **`24.35%` (FY25)**, **`25.03%` (FY26)**.

## 3. Hallucinated Ranking When Structured Facts Weren't in Prompt
- **Symptom:** Asking *"best reven of which comapny"* caused the 3B model to guess `"Wipro"` and emit a blank citation placeholder (`total revenue of [Wipro FY2026, PDF p.101] INR crores`).
- **Fix:** Fed verified gold structured facts directly into the Omnifex AI prompt, added explicit anti-guessing instructions, and added deterministic typo normalization (`normalize_query_text`) so `"reven"` → `"revenue"` and `"comapny"` → `"company"` before classification/retrieval.

## 4. Real-World Unit Mismatch (`INR crore` vs `INR million`)
- **Finding:** TCS Integrated Annual Report FY2026 reports in **`INR crore`**, while Wipro Integrated Annual Report FY2026 reports in **`INR million`** (`1 crore = 10 million`).
- **Why our architecture handled it:** `normalize_to_base_unit()` converts both to base `INR` using Python `Decimal` before arithmetic, avoiding a silent `10x` comparison error.

---

## Next Ablations (On Upcoming RTX 5050 Laptop / Colab T4)
1. BM25-only vs. Dense (`bge-m3`) vs. Hybrid (RRF)
2. IDF-weighted reranker vs. Cross-encoder (`bge-reranker-base`)
3. `qwen2.5:3b` (CPU) vs. `qwen2.5:7b` Q4 (CUDA)
4. Full 3-company (`TCS` + `Infosys` + `Wipro`) × 3-year PDF comparison
