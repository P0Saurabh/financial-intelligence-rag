# Architecture Specification

This document outlines the technical architecture, module responsibilities, API surface, and security guardrails for **Evidence-Verified Financial Intelligence RAG**.

---

## 1. End-to-End System Diagram

![Omnifex AI System Architecture](assets/omnifex_architecture.jpg)

```mermaid
flowchart TD
    A["Official PDFs & Benchmark Corpus"] --> B["Validate & Ingest"]
    B --> C["Parse Pages, Text, Tables & OCR"]
    C --> D["Normalize Metadata & Provenance"]
    D --> E["Section- & Table-Aware Chunks"]
    E --> F["Dense Embeddings & Qdrant"]
    E --> G["BM25 Keyword Index"]
    D --> H["Structured Financial Facts (SQLite/Postgres)"]

    Q["Question"] --> I["Query Classification & Decomposition"]
    I --> J["Company / Period / Metric Filters"]
    J --> F
    J --> G
    F --> K["Reciprocal Rank Fusion (RRF)"]
    G --> K
    K --> L["Cross-Encoder Reranker"]
    L --> M["Evidence Selection"]
    M --> N["LangGraph Research State"]
    H --> N
    N --> O["Allowlisted Decimal Calculator"]
    O --> N
    N --> P["Structured Cited Answer"]
    P --> R["Evidence & Arithmetic Verification"]
    R -->|"Missing evidence (within retry budget)"| J
    R -->|"Verified or explicitly qualified"| S["Report & Source Page Viewer"]
```

---

## 2. Core Functional Modules

### A. Ingestion & Provenance (`ingestion/`)
- Supports local PDF upload and HTTPS ingestion **strictly from allowlisted official domains**.
- Validates MIME/file signature, max size, redirect destination, and SHA-256 checksum.
- Deduplicates by checksum; supports incremental indexing and full deletion (original + chunks + vectors + metadata).
- Required metadata per document:
  - `document_id`, `company`, `ticker`, `period_start`, `period_end`, `fiscal_year`
  - `reporting_basis` (`consolidated` | `standalone`), `currency`, `publication_date`
  - `source_url`, `sha256_checksum`, `parser_version`
- Every chunk evidence ID maps to:
  - `document_id`, `pdf_page_index` (0/1-based documented), `printed_page` (nullable — **never invented**)
  - `section`, and `bbox` / `table_id` / `row_label` / `column_label` when extractable.

### B. Financial-Aware Parsing, Chunking & Retrieval (`parsing/`, `chunking/`, `embeddings/`, `retrieval/`, `reranking/`)
- Extracts headings, paragraphs, captions, and tables using **PyMuPDF** and **Docling**; runs **Tesseract OCR** only on pages where text extraction fails or is degraded. Flags low-quality extractions for review.
- Evaluates three chunking strategies: fixed-size (V1), recursive, and section-/table-aware (V3+).
- Table chunks retain headers, row labels, units, footnotes, and prose context.
- Dual index: **Qdrant** dense vector index + **BM25** sparse keyword index.
- Retrieval pipeline: metadata pre-filters → dense + BM25 search → **Reciprocal Rank Fusion (RRF)** → cross-encoder reranking → deduplication.
- Logs retrieved chunk IDs, scores, retrieval config, and selected evidence IDs on every query.
- Uses LangChain `Document`, splitter, retriever, model adapter, and structured-output interfaces in V2+ while keeping ranking math explicit and inspectable.

### C. Query Understanding & Deterministic Calculations (`reasoning/`, `calculators/`)
- Classifies intent: `factual`, `comparison`, `calculation`, `trend`, `explanatory`, `unsupported`.
- Extracts constraints (`company`, `fiscal_year`, `metric`, `reporting_basis`) and decomposes complex queries into a **bounded** number of subqueries.
- Allowlisted typed Python `Decimal` tools:
  - Revenue growth (%)
  - Operating / Net margin (%)
  - CAGR
  - Debt-to-equity ratio
  - Year-over-year (YoY) change
  - Percentage difference
- Rules:
  - Every operand must reference a cited source fact.
  - Explicitly normalize scale (`thousands`, `millions`, `lakhs`, `crores`), currency, period, and basis.
  - Detect zero denominators, restatements, nulls, and noncomparable inputs.
  - **Never silently convert currencies** — require an explicit dated exchange-rate source if conversion is added.
  - LLM selects tools and arguments; **Python `Decimal` performs all math**.

### D. LangGraph Bounded Agent (`agents/`)
- **Typed State:** `question`, `intent`, `subqueries`, `filters`, `evidence_ids`, `structured_facts`, `calculation_traces`, `answer_draft`, `verification_findings`, `retry_count`, `final_status`.
- **Nodes:**
  `classify → plan → retrieve → rerank → extract_facts → calculate (optional) → compose → verify → finalize / abstain`
- **Bounds:** deterministic conditional edges, max retry budget (default `2` extra retrieval rounds), tool timeouts, max token caps, explicit stop conditions.
- No unrestricted shell, filesystem, or network tools. No multi-agent theater.

### E. Evidence Verification (`verification/`)
- Every material factual statement must reference a retrieved chunk/table/page or a reproducible calculation trace.
- Programmatic checks verify: citation existence, company match, fiscal year match, unit/scale consistency, and exact/tolerance-matched numeric values.
- Optional semantic entailment check or local LLM judge, calibrated against a human-reviewed subset (judge agreement is never treated as proof).
- Final verification labels:
  - `supported`
  - `conflicting`
  - `insufficient`
  - `noncomparable`
- Renders citations as links to exact local PDF pages with short evidence excerpts.

### F. Backend API & Frontend UI (`api/`, `frontend/`)

| Method | Endpoint | Purpose |
|---|---|---|
| `POST` | `/api/documents/upload` | Upload and validate a local PDF |
| `POST` | `/api/documents/ingest` | Ingest from an allowlisted official HTTPS URL |
| `GET` | `/api/documents` | List indexed documents & status |
| `GET` | `/api/documents/{id}` | Get document metadata & parsing summary |
| `DELETE` | `/api/documents/{id}` | Delete original file, metadata, chunks, and vectors |
| `POST` | `/api/research/query` | Run RAG / agent pipeline on a question |
| `POST` | `/api/research/compare` | Run structured multi-company/multi-year comparison |
| `GET` | `/api/research/{id}` | Retrieve saved research run & trace |
| `GET` | `/api/sources/{id}` | Fetch exact evidence excerpt & page provenance |
| `POST` | `/api/evaluation/run` | Trigger evaluation run on a configured suite |
| `GET` | `/api/evaluation/results` | Fetch recorded evaluation metrics |
| `GET` | `/api/health` | Health check (app, Qdrant, DB, Ollama status) |

**Frontend UI (Next.js + TypeScript):** query workspace with company/year filters, answer + evidence panel, financial comparison table + charts on real data, calculation trace drawer, document library & ingestion status, PDF page viewer, and evaluation dashboard.

---

## 3. Hardware Adaptation Strategy

| Available RAM | Recommended Defaults |
|---|---|
| **8 GB** | Small quantized LLM (`qwen2.5:3b` or smaller verified model), lightweight embedding fallback, sequential PDF indexing, aggressive caching, concurrency = 1 |
| **16–32 GB** | `qwen2.5:7b` (if latency is acceptable), `BAAI/bge-m3`, BGE cross-encoder reranker |
| **Optional GPU** | Offload Ollama & Sentence Transformers; CPU fallback must remain functional |

---

## 4. Security & Reliability Guardrails

- **Ingestion safety:** Validate PDF magic bytes, cap upload size, allowlist HTTPS hosts/IPs, block private/internal/metadata IPs (SSRF protection).
- **Prompt-injection defense:** Treat all retrieved PDF text as untrusted data; never execute instructions found inside documents.
- **No arbitrary code execution:** Allowlisted `Decimal` calculators only (no `eval` / `exec` / Python REPL tool).
- **Secrets:** Keep in `.env` (gitignored); never log secrets, tokens, or sensitive document contents.
- **Deletion integrity:** Deleting a document removes original PDF, extracted artifacts, DB records, BM25 entries, and Qdrant vectors.
- **Mandatory edge-case tests:** prompt injection, unsupported question, wrong fiscal year, unit mismatch, duplicate upload, and malformed PDF.
