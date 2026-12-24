# Architecture Specification — Omnifex AI

This document describes the **actual implemented architecture** of Omnifex AI across backend, frontend, storage, security boundaries, and deployment modes.

---

## 1. End-to-End System Diagram

![Omnifex AI System Architecture](assets/omnifex_architecture.jpg)

```mermaid
flowchart TD
    A["PDF Filing / Official Datasheet"] --> B["Validate (Size, %PDF-, SHA-256)"]
    B --> C["Parse Pages & Tables (PyMuPDF / XLSX XML)"]
    C --> D["Chunk (Section & Table-Aware) + Fact Candidates"]
    D --> E["Atomic SQLite Ingest (metadata.db)"]
    H["Human Review Gate (/admin or review_fact.py)"] --> E

    Q["User Question"] --> N["Typo Normalization & Query Planner"]
    N --> R["Cached BM25 + Metadata Filters"]
    R --> O["Optional Dense (Qdrant) + RRF Fusion"]
    O --> X["IDF-Weighted / Optional Cross-Encoder Reranker"]
    X --> S["Prompt-Injection Quarantine & Provenance Check"]
    E --> S
    S --> M["Decimal Calculators (Gold & Reviewed Facts Only)"]
    M --> L["Optional Ollama ID Selector (Never Unverified Prose)"]
    L --> V["Supported Response or Explicit Abstention"]
```

---

## 2. Deployment Modes & Isolation Model

| Mode | Trigger | Corpus / Storage | Auth | Notes |
|---|---|---|---|---|
| **Local / Private Workspace** | Default (`SAAS_MODE=false`, `PUBLIC_READONLY_DEMO=false`) | Single SQLite `metadata.db` + `data/raw/` | Optional `X-API-Key` locally; mandatory ≥32-char key in `production` | Single-workspace tool; optional ML & Ollama available. |
| **Public Read-Only Demo** | `PUBLIC_READONLY_DEMO=true` | Curated export (`scripts/prepare_demo.py`) | Open read-only or optional key | Disables uploads, deletes, admin endpoints, research history persistence, and Ollama. |
| **Customer Workspace Pilot (SaaS)** | `SAAS_MODE=true` | `accounts.sqlite3` + per-account `data/tenants/workspaces/<uuid>/metadata.db` & `raw/` | `Authorization: Bearer <token>` + separate `X-Admin-Key` | Server-derived workspace ID only. Operator endpoints **cannot** read customer corpora. Disables global dense/cross-encoder/LangGraph engines. |

### Production Fail-Closed Startup Invariants (`backend/app/main.py`)
In `APP_ENV=production`:
1. Requires `OMNIFEX_API_KEY` (≥32 chars) unless `PUBLIC_READONLY_DEMO=true` or `SAAS_MODE=true`.
2. If `ENABLE_ADMIN_ENDPOINTS=true`, requires a **separate** `OMNIFEX_ADMIN_KEY` (≥32 chars, distinct from `OMNIFEX_API_KEY`).
3. `PUBLIC_READONLY_DEMO=true` forbids `ENABLE_ADMIN_ENDPOINTS=true`.
4. `SAAS_MODE=true` requires `OMNIFEX_ADMIN_KEY`, `ENABLE_ADMIN_ENDPOINTS=true`, `PUBLIC_READONLY_DEMO=false`, and `ENABLE_DENSE=ENABLE_CROSS_ENCODER=ENABLE_LANGGRAPH=false`.
5. `SAAS_SEED_DB`, if set, must be a separate curated file outside `saas_data_dir` and distinct from the root database.

---

## 3. Core Backend Modules (`backend/app/`)

| Module | Key Files | Responsibility |
|---|---|---|
| **Core & Security** | `core/config.py`, `core/security.py`, `core/accounts.py`, `core/logging.py` | Typed `.env` settings, sliding-window rate limiter, constant-time API/admin key checks, OWASP headers, PBKDF2-HMAC-SHA256 account store (`600,000` iterations), secret-redacting JSON logs. |
| **Ingestion & Store** | `ingestion/validator.py`, `ingestion/store.py` | `%PDF-` signature, size cap, SHA-256 deduplication, HTTPS exact-host allowlist (validation only), atomic SQLite ingestion (`ingest_atomic`), cascading deletes. |
| **Parsing & Facts** | `parsing/pdf_parser.py`, `parsing/fact_extractor.py` | PyMuPDF page/table extraction with conservative `printed_page` detection (`None` when uncertain) and regex candidate extraction tagged `regex_extracted` pending human review. |
| **Chunking** | `chunking/chunker.py` | Fixed-size (`V1`), recursive (`V2`), and section-/table-aware (`V3+`) chunkers carrying `pdf_page_index`, `printed_page`, `currency`, `scale_unit`, and `reporting_basis`. |
| **Retrieval & Rerank** | `retrieval/bm25.py`, `retrieval/dense.py`, `retrieval/fusion.py`, `reranking/reranker.py` | Cached Okapi BM25 (invalidated on corpus mutation), optional versioned Qdrant dense retriever (checks SQLite existence + content digest), RRF (`k=60`), IDF-weighted bigram reranker + optional cross-encoder. |
| **Calculators** | `calculators/financial.py` | Allowlisted Python `Decimal` tools: `yoy_change`, `revenue_growth_pct`, `margin_pct`, `debt_to_equity`, `percentage_difference`, `cagr_pct`. Enforces unit scaling within one currency and rejects currency/basis mismatches and zero denominators. |
| **Reasoning & Verifier** | `reasoning/classifier.py`, `verification/verifier.py` | Deterministic typo normalization (`difflib`), intent classification (including investment-advice refusal), bounded subquery planning, heuristic prompt-injection quarantine, and citation/period/unit verification. |
| **Workflow & LLM** | `agents/workflow.py`, `agents/langgraph_workflow.py`, `llm/ollama.py` | Configurable `V1`–`V4` pipeline with bounded retries (`max_retrieval_retries=2`), `fact_matches_source()` gate, and optional LangGraph wrapper. Optional Ollama selects existing evidence IDs only — generated prose is **never** accepted as a verified financial answer. |
| **API** | `api/routes.py`, `main.py` | Full REST contract (see [api_reference.md](api_reference.md)) with `BoundedSemaphore(2)` query slot limiting and `X-Request-ID` tracing. |

---

## 4. Split UI Architecture (`frontend/`)

The Next.js 15 App Router frontend serves two logical surfaces controlled by `OMNIFEX_UI_SURFACE` in `frontend/src/middleware.ts`:
- `combined` (local default): Customer workspace at `/` and operator console at `/admin`.
- `customer`: Serves `/` only; `/admin` returns `404`.
- `operator`: Internal host; `/` redirects to `/admin`.

Both surfaces share a 3-layer CSS token architecture (`tokens.css` → `globals.css` / `product.css` / `admin.css`). No admin secret is ever placed in `NEXT_PUBLIC_*` variables; operators enter `OMNIFEX_ADMIN_KEY` at runtime (stored in `sessionStorage`).

---

## 5. Offline Operational Scripts (`scripts/`)

- `ingest_pdf.py` — End-to-end PDF validation, parsing, chunking, fact candidate extraction, and atomic SQLite ingest.
- `ingest_tcs_datasheet.py` — Stdlib XLSX XML importer for `64` official TCS IFRS facts (`FY2011–FY2026`).
- `ingest_wipro_reviewed.py` — Imports `6` inspected Wipro consolidated IFRS facts (revenue & operating profit from report p.422 / PDF index `395`).
- `review_fact.py` — Interactive/CLI human review tool to approve or reject pending regex-extracted facts.
- `prepare_demo.py` — Exports an explicitly approved public-only SQLite database without research history or raw PDFs.
- `build_dense_index.py` — Builds a versioned Qdrant collection and swaps its alias atomically (optional `[rag]` extras).
- `run_financebench_eval.py` — Runs controlled `V1`–`V4` retrieval evaluation and writes JSON records to `evaluation/results/`.
- `start_local.ps1` / `start_split.ps1` — PowerShell launchers for single-host and split-UI local runs.

---

## 6. Public Edition (`web/`)

A separate deployment that shares the SEC source data and the principles, but no running code, with the backend above.

```mermaid
flowchart LR
  SEC[SEC companyfacts JSON] --> B[build_public_data.py]
  B --> J[Static JSON, one file per company]
  J --> E1[Engine in the browser]
  J --> E2[Same engine in the Worker]
  E1 --> P[Pages and answers]
  E2 --> A["/api/ask and /mcp"]
  P -. declined question .-> S["/api/suggest"]
  S --> AI[Workers AI proposes a plan]
  AI --> V[Code checks it and writes the question]
  V -. suggestion .-> P
```

Details and data rules: [public_edition.md](public_edition.md). Reasons: ADR-011 to ADR-015 in [adr.md](adr.md).
