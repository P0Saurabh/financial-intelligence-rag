# Architecture Decision Records (ADRs)

Concise records explaining the **why**, **alternatives considered**, and **consequences** behind Omnifex AI's core technical choices.

---

## ADR-001: Local-First, ₹0 Paid-API Architecture
- **Context:** Portfolio MVP built on a consumer laptop (Ryzen 5 5600H, 15.35 GB RAM) with a strict ₹0 paid-services constraint and planned upgrade to a Ryzen 7 8745HS + RTX 5050 (8 GB VRAM).
- **Decision:** All core components run locally with CPU-safe defaults (`SQLite`, pure-Python `BM25`, `Decimal`, optional local Ollama `qwen2.5:3b`) configured exclusively via `.env`.
- **Alternatives:** OpenAI/Anthropic APIs (violates ₹0 rule and hides local engineering); managed cloud vector DBs (unnecessary cost/latency).
- **Consequence:** Zero ongoing cost and full offline reproducibility; upgrading hardware later requires editing `.env` values, not rewriting code.

## ADR-002: Deterministic Python `Decimal` Tools Over LLM Arithmetic
- **Context:** LLMs predict tokens rather than computing exact arithmetic, and IEEE-754 `float` introduces binary rounding errors.
- **Decision:** LLM/planner selects allowlisted typed functions (`calc_revenue_growth_pct`, `calc_margin_pct`, `calc_yoy_change`, `calc_debt_to_equity`, `calc_percentage_difference`, `calc_cagr_pct`). Python `Decimal` executes every calculation with explicit scale normalization (`unit` → `billion`) and strict rejection of currency/basis mismatches.
- **Alternatives:** Letting the LLM compute inline (hallucination-prone); unrestricted Python REPL tool (arbitrary code execution risk).
- **Consequence:** Zero arithmetic hallucinations, auditable operand provenance, and zero `eval`/`exec` attack surface.

## ADR-003: Gold Official-Datasheet Facts Take Precedence Over Regex PDF Extraction
- **Context:** Regex extraction from 360–548 page PDFs captures noisy numbers (e.g., footnotes, sub-tables) alongside real income-statement totals.
- **Decision:** Ingest official Excel datasheets (`TCS_Data_Sheet_Q2FY27.xlsx`) as `gold_official_datasheet:*` facts, and enforce deterministic precedence in `_dedupe_preferred_facts()`. Also inject verified gold facts directly into the Omnifex AI prompt.
- **Consequence:** Eliminates bogus calculated margins (`6,683,800%`) and prevents small local models from guessing rankings when numbers are missing.

## ADR-004: IDF-Weighted Bigram Reranker Fallback (Driven by Real Ablation)
- **Context:** On 150 real `FinanceBench` questions, our initial unweighted token-overlap reranker regressed Recall@5 from **`0.6111` (BM25 only) to `0.5322` (`-7.9 pp`)**.
- **Decision:** Replace unweighted overlap with an IDF-weighted, stopword-aware, bigram + RRF-preserving reranker.
- **Consequence:** Recovered **`+6.56 pp` Recall@5** (`0.5322 → 0.5978`) with zero extra ML dependencies; honestly documents that pure BM25 (`0.6111`) still edges it until a real cross-encoder (`bge-reranker-base`) is enabled on CUDA.

## ADR-005: Separate PDF Page Index vs. Printed Page Label
- **Context:** Real SEC and Indian filings rarely align 0-based PDF indices with printed page footers (e.g., `3M_2018_10K` has PDF index `59` vs. printed page `60`).
- **Decision:** Store `pdf_page_index` (required integer, 0-based) and `printed_page` (nullable string, conservatively extracted — **never invented**).
- **Consequence:** Traceable citations without off-by-one confusion or fabricated page numbers.

## ADR-006: Zero-Dependency Security Middleware (Optional Auth + Rate Limiting)
- **Context:** Local dev needs frictionless access, while any future public hosting requires authentication, rate limiting, and OWASP headers.
- **Decision:** Implement `SlidingWindowRateLimiter`, constant-time `X-API-Key` verification (active when `OMNIFEX_API_KEY` is set), and security headers directly in FastAPI middleware.
- **Consequence:** Local dev works immediately out of the box; setting one env var hardens deployment with zero extra packages.
