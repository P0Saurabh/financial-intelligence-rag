# Scope & Positioning

This document clearly defines **what exact thing** we are building, **whether it is general or specific**, **what problem it solves**, and where the hard boundaries are.

---

## 1. What Exact Thing Is This?

**Evidence-Verified Financial Intelligence RAG** is a **local-first, multi-document financial research assistant** designed to answer factual, comparative, and quantitative questions over official corporate annual reports and financial filings.

Every output combines four properties:
1. **Retrieval with provenance** — exact document, PDF page index, printed page (only if known), section, and table/row/cell reference.
2. **Deterministic arithmetic** — the LLM selects allowlisted tools; Python `Decimal` functions compute revenue growth, operating margin, CAGR, debt-to-equity, YoY change, and percentage difference.
3. **Unit, period & basis normalization** — distinguishes crores/lakhs/millions/thousands, currencies, fiscal years, and consolidated vs. standalone figures. Never silently converts currencies.
4. **Verification & abstention** — flags each claim as `supported`, `conflicting`, `insufficient`, or `noncomparable` and abstains when evidence is unresolved.

### Example Target Query
> *"Compare TCS, Infosys, and Wipro across three completed financial years on revenue growth, operating margin, profit, and debt. Show source figures, formulas, units, reporting basis, and cited pages; explain any missing or incompatible data."*

---

## 2. General vs. Specific?

| Dimension | Answer | Explanation |
|---|---|---|
| **Product / MVP** | **Specific (Vertical)** | Built specifically for **corporate financial filings** (annual reports of TCS, Infosys, Wipro) and **multi-year financial comparison & verification**. |
| **Core Architecture** | **Generalizable Pattern** | The engineering pattern — *provenance-preserving ingestion → hybrid retrieval + reranking → structured fact extraction → deterministic tool calling → bounded verification loop* — transfers directly to other high-stakes document domains (legal contracts, clinical trials, compliance policies, engineering specs). |
| **Evaluation** | **Specific Benchmarks** | Measured against financial QA and numerical reasoning datasets (FinanceBench, T2-RAGBench, FinQA, TAT-QA) — not generic chat quality. |

**Why build specific instead of generic?**
A generic "Chat with any PDF" app is saturated, easy to fake, and impossible to evaluate rigorously. Narrowing to financial filings creates clear, verifiable ground truth: numbers either match the table or they don't; citations either point to the right page/year/basis or they don't; arithmetic is either exact or wrong.

---

## 3. What Problem Does It Solve?

Naive PDF chatbots break systematically on real corporate filings:

| Failure Mode of Naive PDF Chatbots | Root Cause | How This Project Solves It |
|---|---|---|
| **Dropped or mangled tables** | Fixed-size text splitting strips headers, row labels, units, and footnotes | Financial-aware parsing (PyMuPDF + Docling), table-aware chunking, and structured fact extraction |
| **Wrong year / wrong company / wrong basis** | Pure vector similarity ignores `fiscal_year`, `company`, and `consolidated/standalone` | Mandatory metadata schema + filtered hybrid search (dense + BM25 + RRF) |
| **Hallucinated arithmetic** | LLMs predict digits instead of computing them | Allowlisted Python `Decimal` calculator tools with explicit named formulas and traces |
| **Unit & currency mixing** | Adding crores to millions or silently comparing INR to USD | Explicit scale/currency normalization rules; dated FX source required for conversion; otherwise mark `noncomparable` |
| **Fake or missing citations** | LLM generates plausible page numbers from memory | Evidence IDs tied directly to extracted chunks/tables; programmatic citation validation |
| **Overconfident guessing** | No stop condition or abstention state | Verification labels (`supported`, `conflicting`, `insufficient`, `noncomparable`) with bounded retries and abstention |
| **Unverifiable hype** | Demos run on cherry-picked screenshots with no ablations | Same corpus & held-out test set across V1 → V2 → V3 → V4 with real recorded metrics |

---

## 4. Target Audience & Portfolio Value

- **Audience:** AI / GenAI / LLM Engineering recruiters, hiring managers, and technical interviewers evaluating fresher / early-career candidates.
- **What it demonstrates:**
  - Deep RAG fundamentals (not just calling a wrapper library)
  - Meaningful, explainable use of **LangChain** (V2+) and **LangGraph** (V4)
  - Practical **zero-cost local inference** engineering (hardware-aware quantization, CPU fallback)
  - Rigorous **evaluation hygiene** (held-out splits, ablations, failure analysis, honest limitations)
  - **Security & reliability** awareness (prompt-injection resistance, domain allowlisting, no arbitrary code execution)

---

## 5. In-Scope vs. Out-of-Scope

### In Scope (MVP)
- 3 companies (**TCS, Infosys, Wipro**), 3 completed reporting years per company (9–15 official English PDFs)
- Local PDF upload & allowlisted HTTPS official-domain ingestion
- Question answering, multi-company/multi-year comparison, deterministic financial calculations
- Page/table-grounded citations and explicit abstention
- Progressive V1 → V2 → V3 → V4 implementations and held-out benchmark evaluation
- FastAPI backend, Next.js TypeScript UI, Docker Compose local packaging, offline GitHub Actions unit tests

### Out of Scope (Explicit Exclusions)
- Live stock trading or execution of financial transactions
- Personalized investment advice or automated portfolio recommendations
- Paid APIs, subscriptions, GPU rentals, or paid hosting
- Pretraining a foundation model from scratch
- Guaranteed 24/7 free public inference hosting (local Docker demo + recorded video is the deliverable)
- Mandatory GraphRAG or multi-agent overengineering
- Broad web scraping

### Stretch Goals (Only After MVP Passes All Acceptance Criteria)
- Advanced chart/figure vision extraction
- Read-only MCP research/calculation tools
- Self-hosted Langfuse observability
- Lightweight LoRA/QLoRA fine-tuning (only if evaluation justifies it)
