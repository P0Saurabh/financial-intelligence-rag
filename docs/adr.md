# Architecture Decision Records (ADRs)

Concise records documenting the **context**, **decision**, **alternatives**, and **consequences** behind Omnifex AI's engineering choices.

---

## ADR-001: Local-First, ₹0 Paid-API Architecture
- **Context:** Built on a consumer laptop (Ryzen 5 5600H, 15.35 GB RAM) with a strict ₹0 paid-services constraint and a planned upgrade path (Ryzen 7 8745HS + RTX 5050 8 GB).
- **Decision:** Keep the default stack CPU-safe and dependency-light (`SQLite`, cached pure-Python `BM25`, Python `Decimal`, optional local Ollama). Optional ML engines (`Qdrant`, `SentenceTransformers`, `CrossEncoder`, `LangGraph`) are gated behind `.env` flags.
- **Consequence:** Zero ongoing cost and reproducible local tests; scaling hardware requires config changes, not rewrites.

## ADR-002: Deterministic Python `Decimal` Tools Over LLM Arithmetic
- **Context:** LLMs predict tokens rather than computing exact arithmetic; IEEE-754 `float` introduces binary rounding errors.
- **Decision:** Execute all financial math inside allowlisted Python `Decimal` functions with exact scale normalization (`unit` → `billion`) and strict rejection of currency mismatches, reporting-basis mismatches, and zero denominators.
- **Consequence:** Auditable operand provenance and zero `eval`/`exec` attack surface.

## ADR-003: Gold Official-Datasheet Facts Take Precedence Over Regex PDF Extraction
- **Context:** Regex extraction from 360–548 page PDFs captures noisy footnotes and sub-totals alongside income-statement totals.
- **Decision:** Ingest official spreadsheets (`TCS_Data_Sheet_Q2FY27.xlsx`) as `gold_official_datasheet:*` facts, and enforce deterministic precedence in `_dedupe_preferred_facts()`.
- **Consequence:** Eliminates noisy calculated margins and duplicate-period errors.

## ADR-004: IDF-Weighted Bigram Reranker Fallback (Driven by Real Ablation)
- **Context:** On `150` real `FinanceBench` questions, an initial unweighted token-overlap reranker regressed Recall@5 from **`0.6111` (BM25) to `0.5322` (`-7.9 pp`)**.
- **Decision:** Replace unweighted overlap with an IDF-weighted, stopword-aware, bigram + RRF-preserving reranker.
- **Consequence:** Recovered **`+6.56 pp` Recall@5** (`0.5322 → 0.5978`) on the unfiltered diagnostic; on the Dec 18 corpus-aware filtered diagnostic, `V2–V4` reach **`0.8656` Recall@5** with higher MRR (`0.6630` vs `0.6442`) and nDCG@5 (`0.7075` vs `0.6970`).

## ADR-005: Separate `pdf_page_index` vs. Nullable `printed_page`
- **Context:** Real filings rarely align 0-based PDF indices with printed footers (e.g., `3M_2018_10K` PDF index `59` vs. printed page `60`).
- **Decision:** Store `pdf_page_index` (required, 0-based) separately from `printed_page` (nullable — **never invented**).
- **Consequence:** Accurate citations without off-by-one drift.

## ADR-006: Zero-Dependency Security Middleware
- **Context:** Local dev needs low friction; production requires auth, rate limiting, and baseline HTTP hardening.
- **Decision:** Implement `SlidingWindowRateLimiter`, constant-time `X-API-Key` / `X-Admin-Key` verification, and OWASP headers directly in FastAPI middleware.
- **Consequence:** Works offline with zero extra packages.

## ADR-007: Optional LLM as Evidence-ID Selector Only (Never Unverified Prose)
- **Context:** Small local models (e.g., `qwen2.5:3b`) can still fabricate numbers or rankings even when given retrieved text (observed during live testing when a missing Wipro figure led to a guessed ranking).
- **Decision:** Treat optional Ollama output strictly as a selector over existing evidence IDs. Verified financial answers and numbers come **only** from reviewed/gold structured facts and `Decimal` calculators; retrieved passages are displayed as research evidence, not validated claims.
- **Consequence:** Drastically lowers hallucination risk at the cost of more conservative abstentions on unreviewed datasets (e.g., FinanceBench).

## ADR-008: Human Review Gate for Regex-Extracted Facts
- **Context:** Automated regex extraction from PDFs is useful for discovery but unsafe as ground truth.
- **Decision:** Tag regex facts `regex_extracted` and block them from verified answers until approved via `scripts/review_fact.py` or `POST /api/admin/facts/{fact_id}/review` with `source_checked: true` and passing `fact_matches_source()`.
- **Consequence:** Clean separation between candidate extraction and auditable financial figures.

## ADR-009: Per-Account SQLite Isolation & Split UI Surfaces
- **Context:** Enabling a multi-customer pilot without introducing PostgreSQL/Redis operational overhead or cross-tenant leakage.
- **Decision:** In `SAAS_MODE=true`, store credentials/sessions (PBKDF2-HMAC-SHA256, hashed tokens) in `accounts.sqlite3` and give each server-generated UUID account its own SQLite database and `raw/` directory. Split customer (`/`) and operator (`/admin`) UI surfaces via `OMNIFEX_UI_SURFACE`.
- **Consequence:** Strong workspace isolation in a single-host pilot with zero daemon dependencies; operator endpoints cannot read customer corpora.

## ADR-010: Fail-Closed Production Startup Guards
- **Context:** Misconfigured env vars (e.g., missing API key, reused admin key, enabled admin endpoints in a public demo) are the most common deployment failure mode.
- **Decision:** Enforce hard `RuntimeError` checks in `create_app()` when `APP_ENV=production`, `PUBLIC_READONLY_DEMO=true`, or `SAAS_MODE=true`.
- **Consequence:** Unsafe deployments fail immediately at boot instead of serving traffic insecurely.

---

# Public edition (`web/`)

## ADR-011: One Cloudflare Worker With Static Data, No Database
- **Context:** The private edition needs a running Python server and a SQLite file. Free Python hosts usually sleep when idle, so a visitor's first request is slow.
- **Decision:** Precompute the SEC facts into small JSON files, one per company, and serve them as static files. The browser does the calculation with the same TypeScript engine the API uses.
- **Consequence:** Pages cost nothing to serve and nothing sleeps. Data changes need a rebuild and deploy. PDF upload stays in the private edition.

## ADR-012: Keep Every Filed Value, Not Only the Latest
- **Context:** One period can have several filed values. Johnson & Johnson reported FY2021 revenue as $93.8B, then as $78.7B after separating Kenvue. Comparing FY2020 with the later FY2021 figure shows a fall that did not happen.
- **Decision:** Store each filing's value. Take growth from one filing that reports both years. Break chart lines where two points are not like for like.
- **Consequence:** Files are larger, but differences between filings are visible instead of silently distorting results.

## ADR-013: Every Word Must Be Understood
- **Context:** An adversarial review of about 690 questions found the arithmetic sound, while the planner ignored words it did not know. "AWS revenue" returned all of Amazon's revenue and called it verified.
- **Decision:** Decline a question containing any word that is neither recognised nor on a short filler list, and name the word.
- **Consequence:** More questions are declined. An answer that is shown is an answer to the question that was asked.

## ADR-014: AI May Suggest a Question, Never Answer One
- **Context:** With an AI planner behind the rules, a plausible but wrong plan turned correct declines into verified answers, even though the model never supplied a number.
- **Decision:** For a declined question, the model may propose a plan. Code validates it, rewrites it as a standard question, checks that it can be answered, and offers it as a link.
- **Consequence:** A model mistake costs the visitor an unhelpful suggestion, not a wrong figure. The site works fully without AI.

## ADR-015: Omit a Measure Rather Than Show a Partial One
- **Context:** XBRL tags can hold a slice of what their name suggests. One tag gave Johnson & Johnson R&D of $0.48B for FY2023; the income statement line is $15.1B. "Cash and due from banks" left out most of the large banks' cash.
- **Decision:** Choose tags in a fixed order, document each company exception, and leave the measure out when no tag holds the full line. Never type in a figure by hand.
- **Consequence:** Some companies have gaps. Each fix has a regression test.
